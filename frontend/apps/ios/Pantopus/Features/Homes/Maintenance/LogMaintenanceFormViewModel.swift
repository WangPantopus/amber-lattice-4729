//
//  LogMaintenanceFormViewModel.swift
//  Pantopus
//
//  P2.9 — Backs the Log-maintenance / Edit-maintenance form. Posts to
//  `POST /api/homes/:id/maintenance` (or PUT for an edit) and — when a
//  next-due date is provided — also creates a calendar reminder via
//  `POST /api/homes/:id/events` so the household calendar surfaces the
//  upcoming task.
//
//  Field encoding notes
//  --------------------
//  Receipts use private Home Documents and the log's existing document_id.
//  The server value is authoritative when reopening detail or editing an entry.
//

// swiftlint:disable file_length

import Foundation
import Observation
import SwiftUI

/// Outbound events from the form. The hosting nav-stack listens and
/// translates these into route mutations.
public enum LogMaintenanceFormEvent: Sendable, Equatable {
    case dismiss
    case created(taskId: String)
    case updated(taskId: String)
}

/// Whether the form is creating a new task or editing an existing one.
public enum LogMaintenanceFormMode: Sendable, Equatable {
    case create
    case edit(taskId: String)
}

@Observable
@MainActor
// swiftlint:disable:next type_body_length
final class LogMaintenanceFormViewModel {
    // MARK: - Form fields

    var category: MaintenanceCategory
    var title: String
    var dateCompleted: Date
    var performedBy: MaintenancePerformedBy
    var performerName: String
    var performerContact: String
    var costText: String
    var notes: String
    var photos: [MaintenanceDraftFile]
    var receipt: MaintenanceDraftFile?
    private(set) var existingReceiptId: String?
    private(set) var receiptChanged = false
    /// The entry being edited, as it was read; nil for a new one, and until it is read.
    private var saved: MaintenanceTaskDTO?
    private(set) var isReadingReceipt = false
    var nextDueEnabled: Bool
    var nextDueDate: Date
    var recurrence: MaintenanceRecurrence

    // MARK: - Submit state

    private(set) var isSubmitting: Bool = false
    private(set) var submitError: String?
    private(set) var pendingEvent: LogMaintenanceFormEvent?
    /// Whether the form has been touched relative to its initial pose.
    /// Drives the close-confirm sheet in `FormShell`.
    private(set) var isDirty: Bool = false
    /// `true` while the form is fetching the existing task in edit
    /// mode. Drives a shimmer overlay on the form body.
    private(set) var isLoadingExisting: Bool = false
    private var hasLoadedExisting = false
    private var hasPersistedCategory = false

    // MARK: - Dependencies

    private let homeId: String
    private let mode: LogMaintenanceFormMode
    private let api: APIClient
    private let draftStore: MaintenanceDraftStore
    private let uploader: MultipartUploader
    private let authority: HomeDashboardAccess
    private let now: @Sendable () -> Date
    private var initial: Snapshot
    private var pendingCreate: (draft: CreateMaintenanceRequest, id: String)?

    /// Max photos the form accepts — matches the design's "up to 4".
    static let maxPhotos: Int = 4

    /// One photo slot index → file pair. The slot index lets the UI
    /// pre-render four placeholder tiles even on a fresh form.
    struct PhotoSlot: Hashable, Identifiable {
        let id: Int
        let file: MaintenanceDraftFile?
    }

    var photoSlots: [PhotoSlot] {
        (0..<Self.maxPhotos).map { idx in
            PhotoSlot(id: idx, file: idx < photos.count ? photos[idx] : nil)
        }
    }

    /// Title is required; an optional cost must be a complete valid amount.
    var canSubmit: Bool {
        !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && costError == nil && !isSubmitting && !isLoadingExisting && !isReadingReceipt && hasLoadedExisting
    }

    var costError: String? {
        guard !costText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              Self.parseCost(costText) == nil else { return nil }
        return "Enter a cost of $0 or more, below $10 billion, with up to two decimal places."
    }

    /// Headline for the form shell — switches between Log and Edit.
    var screenTitle: String {
        switch mode {
        case .create: "Log maintenance"
        case .edit: "Edit maintenance"
        }
    }

    var submitLabel: String {
        switch mode {
        case .create: "Log"
        case .edit: "Save"
        }
    }

    private struct Snapshot: Equatable {
        let category: MaintenanceCategory
        let title: String
        let dateCompleted: Date
        let performedBy: MaintenancePerformedBy
        let performerName: String
        let performerContact: String
        let costText: String
        let notes: String
        let photos: [MaintenanceDraftFile]
        let receipt: MaintenanceDraftFile?
        let nextDueEnabled: Bool
        let nextDueDate: Date
        let recurrence: MaintenanceRecurrence
    }

    init(
        homeId: String,
        mode: LogMaintenanceFormMode = .create,
        existing: MaintenanceTaskDTO? = nil,
        api: APIClient = .shared,
        draftStore: MaintenanceDraftStore = .shared,
        uploader: MultipartUploader = .shared,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.homeId = homeId
        self.mode = mode
        self.api = api
        self.draftStore = draftStore
        self.uploader = uploader
        authority = HomeDashboardAccess(homeId: homeId, api: api)
        self.now = now

        // Compute the initial pose into a Snapshot first so the
        // stored-property assignments below can read from it without
        // tripping Swift's "self used before all stored properties
        // initialized" diagnostic.
        let snapshot = Self.makeInitialSnapshot(
            mode: mode,
            existing: existing,
            draftStore: draftStore,
            baseNow: now()
        )
        category = snapshot.category
        title = snapshot.title
        dateCompleted = snapshot.dateCompleted
        performedBy = snapshot.performedBy
        performerName = snapshot.performerName
        performerContact = snapshot.performerContact
        costText = snapshot.costText
        notes = snapshot.notes
        photos = snapshot.photos
        receipt = snapshot.receipt
        existingReceiptId = existing?.documentId
        saved = existing
        nextDueEnabled = snapshot.nextDueEnabled
        nextDueDate = snapshot.nextDueDate
        recurrence = snapshot.recurrence
        initial = snapshot
        hasPersistedCategory = existing?.category.flatMap(MaintenanceCategory.init(rawValue:)) != nil
        switch mode {
        case .create: hasLoadedExisting = true
        case let .edit(taskId): hasLoadedExisting = existing?.id == taskId
        }
    }

    private static func makeInitialSnapshot(
        mode: LogMaintenanceFormMode,
        existing: MaintenanceTaskDTO?,
        draftStore: MaintenanceDraftStore,
        baseNow: Date
    ) -> Snapshot {
        let nextWeek = baseNow.addingTimeInterval(30 * 24 * 60 * 60)
        if case let .edit(taskId) = mode {
            let dto = existing
            let stored = draftStore.draft(for: taskId)
            let inferredCategory = MaintenanceCategory.from(task: dto?.task)
            let dueParsed: Date? = {
                guard let dueIso = dto?.dueDate else { return nil }
                return MaintenanceListViewModel.parseDate(dueIso)
            }()
            return Snapshot(
                category: dto?.category.flatMap(MaintenanceCategory.init(rawValue:)) ?? inferredCategory,
                title: dto?.task ?? "",
                dateCompleted: Self.parsePerformedDate(dto: dto) ?? baseNow,
                performedBy: Self.inferPerformedBy(vendor: dto?.vendor, stored: stored),
                performerName: dto?.vendor ?? "",
                performerContact: dto?.performerContact ?? "",
                costText: Self.format(cost: dto?.cost),
                notes: dto?.notes ?? "",
                photos: [],
                receipt: nil,
                nextDueEnabled: dueParsed != nil,
                nextDueDate: dueParsed ?? nextWeek,
                recurrence: MaintenanceRecurrence(raw: dto?.recurrence) ?? .none
            )
        } else {
            return Snapshot(
                category: .generic,
                title: "",
                dateCompleted: baseNow,
                performedBy: .self,
                performerName: "",
                performerContact: "",
                costText: "",
                notes: "",
                photos: [],
                receipt: nil,
                nextDueEnabled: false,
                nextDueDate: nextWeek,
                recurrence: .none
            )
        }
    }

    // MARK: - Async load (edit mode)

    /// Fetches the existing task and re-applies it to the form's
    /// fields. No-op for create mode. Idempotent — safe to call from
    /// `.task { … }` and `.refreshable { … }`.
    func loadIfNeeded() async {
        guard case let .edit(taskId) = mode else { return }
        guard !hasLoadedExisting, !isLoadingExisting else { return }
        isLoadingExisting = true
        submitError = nil
        defer { isLoadingExisting = false }
        do {
            let response: GetHomeMaintenanceResponse = try await api.request(
                HomesEndpoints.maintenance(homeId: homeId)
            )
            guard let dto = response.tasks.first(where: { $0.id == taskId }) else {
                submitError = "This maintenance entry is no longer available. Close this form and refresh the list."
                return
            }
            apply(existing: dto, taskId: taskId)
        } catch {
            submitError = "Couldn't load this maintenance entry. Close and reopen it to try again."
        }
    }

    /// The form checks current authority before enabling or committing a write. `nil` means the
    /// check couldn't complete: the draft stays and the next Save checks again before writing.
    func confirmPermission() async -> Bool? {
        do {
            let canManage = try await authority.read().access?.canManageMaintenance == true
            if !canManage { submitError = "You don't have permission to manage maintenance." }
            return canManage
        } catch {
            submitError = "Couldn't confirm your permission to manage maintenance. Check your connection and try again."
            return nil
        }
    }

    private func apply(existing dto: MaintenanceTaskDTO, taskId: String) {
        let stored = draftStore.draft(for: taskId)
        let inferredCategory = MaintenanceCategory.from(task: dto.task)
        hasPersistedCategory = dto.category.flatMap(MaintenanceCategory.init(rawValue:)) != nil
        category = dto.category.flatMap(MaintenanceCategory.init(rawValue:)) ?? inferredCategory
        title = dto.task
        if let parsed = Self.parsePerformedDate(dto: dto) {
            dateCompleted = parsed
        }
        performedBy = Self.inferPerformedBy(vendor: dto.vendor, stored: stored)
        performerName = dto.vendor ?? ""
        performerContact = dto.performerContact ?? ""
        costText = Self.format(cost: dto.cost)
        notes = dto.notes ?? ""
        photos = []
        receipt = nil
        existingReceiptId = dto.documentId
        saved = dto
        receiptChanged = false
        recurrence = MaintenanceRecurrence(raw: dto.recurrence) ?? .none
        if let dueIso = dto.dueDate, let parsedDue = MaintenanceListViewModel.parseDate(dueIso) {
            nextDueEnabled = true
            nextDueDate = parsedDue
        }
        initial = currentSnapshot()
        isDirty = false
        hasLoadedExisting = true
        submitError = nil
    }

    // MARK: - Mutations

    func recomputeDirty() {
        isDirty = currentSnapshot() != initial || receiptChanged
    }

    func addPhoto(_ file: MaintenanceDraftFile) {
        guard photos.count < Self.maxPhotos else { return }
        photos.append(file)
        recomputeDirty()
    }

    func removePhoto(id: UUID) {
        photos.removeAll { $0.id == id }
        recomputeDirty()
    }

    func pickReceipt(_ file: MaintenanceDraftFile?) {
        receipt = file
        receiptChanged = true
        recomputeDirty()
    }

    /// A photo of the receipt dropped on it, no larger than a picked file may be.
    func takeReceipt(_ photo: DroppedPhoto) {
        guard !isReadingReceipt, !isSubmitting else { return }
        guard photo.data.count <= CLAIM_FILE_MAX_BYTES else {
            submitError = "Choose a file of 25 MB or less."
            return
        }
        submitError = nil
        pickReceipt(MaintenanceDraftFile(filename: "receipt.\(photo.fileExtension)", mimeType: photo.mimeType, data: photo.data))
    }

    func readReceipt(_ url: URL) async {
        guard !isReadingReceipt, !isSubmitting else { return }
        isReadingReceipt = true
        submitError = nil
        defer { isReadingReceipt = false }
        let generation = AuthManager.shared.requestSessionGeneration
        do {
            let file = try await Task.detached(priority: .userInitiated) { try DocumentFileReader.read(url) }.value
            guard !Task.isCancelled, AuthManager.shared.requestSessionGeneration == generation else { return }
            guard let bytes = file.data, let mime = file.mimeType,
                  mime == "application/pdf" || mime.hasPrefix("image/") else {
                throw APIError.clientError(status: 400, message: "Choose a PDF or image for the receipt.")
            }
            pickReceipt(MaintenanceDraftFile(filename: file.filename, mimeType: mime, data: bytes))
        } catch {
            guard AuthManager.shared.requestSessionGeneration == generation else { return }
            submitError = (error as? APIError)?.errorDescription ?? "Couldn't open this receipt. Try choosing it again."
        }
    }

    func consumeEvent() {
        pendingEvent = nil
    }

    func cancel() {
        pendingEvent = .dismiss
    }

    // MARK: - Submit

    func submit() async {
        guard canSubmit else { return }
        isSubmitting = true
        submitError = nil
        defer { isSubmitting = false }

        let trimmedTitle = title.trimmingCharacters(in: .whitespaces)
        let vendor = vendorEncoding(currentSnapshot())
        let contact = performedBy == .contractor
            ? performerContact.trimmingCharacters(in: .whitespaces) : ""
        let parsedCost = Self.parseCost(costText)
        let dueIso = nextDueEnabled ? Self.isoDayString(from: nextDueDate) : nil

        do {
            let generation = AuthManager.shared.requestSessionGeneration
            let documentId = try await uploadReceiptIfNeeded()
            guard !Task.isCancelled, AuthManager.shared.requestSessionGeneration == generation else { return }
            let response: HomeMaintenanceResponse
            switch mode {
            case .create:
                var req = CreateMaintenanceRequest(
                    task: trimmedTitle,
                    notes: notes,
                    category: category.rawValue,
                    performerContact: contact,
                    vendor: vendor,
                    cost: parsedCost,
                    recurrence: recurrence.rawValue,
                    dueDate: dueIso,
                    performedAt: Self.isoTimestampString(from: dateCompleted),
                    status: "completed"
                )
                req.documentId = documentId
                if pendingCreate?.draft != req { pendingCreate = (req, UUID().uuidString) }
                req.clientRequestId = pendingCreate?.id
                response = try await api.request(
                    HomesEndpoints.createMaintenance(homeId: homeId, request: req)
                )
            case let .edit(taskId):
                var req = UpdateMaintenanceRequest(
                    task: trimmedTitle == initial.title.trimmingCharacters(in: .whitespaces) ? nil : trimmedTitle,
                    notes: notes == initial.notes ? nil : notes,
                    category: category == initial.category && hasPersistedCategory ? nil : category.rawValue,
                    performerContact: performerContact == initial.performerContact && performedBy == initial.performedBy ? nil
                        : contact,
                    vendor: vendor == vendorEncoding(initial) ? nil : vendor,
                    cost: costText == initial.costText ? nil : parsedCost,
                    recurrence: recurrence.rawValue,
                    dueDate: dueIso,
                    performedAt: dateCompleted == initial.dateCompleted ? nil : Self.isoTimestampString(from: dateCompleted),
                    status: nil, // Don't reset status on edit.
                    clearVendor: vendor == nil && vendorEncoding(initial) != nil,
                    clearCost: costText.trimmingCharacters(in: .whitespaces).isEmpty
                        && Self.parseCost(initial.costText) != nil
                )
                req.documentId = receiptChanged ? documentId : nil
                req.clearDocument = receiptChanged && receipt == nil
                response = try await api.request(
                    HomesEndpoints.updateMaintenance(homeId: homeId, taskId: taskId, request: req)
                )
            }

            if receiptChanged, response.task.documentId != documentId { throw APIError.invalidResponse }

            pendingCreate = nil
            let taskId = response.task.id
            // The log and the Home's other kept copies are out of date (Instant Screens).
            ScreenStore.store(for: api).markStale(topics: [ScreenTopic.home(homeId)])
            persistExtras(for: taskId)

            // Best-effort calendar reminder. A failure here doesn't
            // block the maintenance log — the row is already saved.
            // Launch cut #7 (Household extras): while the home calendar is
            // hidden, the event would show nowhere yet still mark the home
            // busy for scheduling, so only the next-due date on the row is kept.
            if nextDueEnabled, LaunchFeatures.householdExtras {
                await postCalendarReminder(taskTitle: trimmedTitle, due: nextDueDate)
            }

            Analytics.track(.ctaLogMaintenanceSubmit(result: .success))
            switch mode {
            case .create:
                pendingEvent = .created(taskId: taskId)
            case .edit:
                pendingEvent = .updated(taskId: taskId)
            }
        } catch {
            Analytics.track(.ctaLogMaintenanceSubmit(result: .error))
            submitError = (error as? APIError)?.errorDescription
                ?? "Couldn't save this maintenance entry."
        }
    }

    /// The picked file's ID and metadata stay fixed across retries, including a
    /// successful upload followed by an unconfirmed maintenance write.
    private func uploadReceiptIfNeeded() async throws -> String? {
        guard receiptChanged, let receipt else { return nil }
        let uploadId = receipt.id.uuidString.lowercased()
        let response = try await uploader.uploadHomeDocument(
            homeId: homeId,
            uploadId: uploadId,
            file: MultipartFile(fieldName: "file", filename: receipt.filename, mimeType: receipt.mimeType, data: receipt.data),
            metadata: CreateDocumentRequest(docType: "receipt", title: receipt.filename, visibility: "members")
        )
        guard response.document.id.lowercased() == uploadId,
              response.document.fileId == response.document.id,
              response.document.contentURL != nil else { throw APIError.invalidResponse }
        return response.document.id
    }

    /// Calendar reminder for the next-due date. Reuses the existing
    /// home-events endpoint that powers the Calendar tab — no new
    /// backend wiring needed. Failures are swallowed; the toast on the
    /// calendar tab will surface the missing event on next refresh if
    /// the network call ultimately failed.
    private func postCalendarReminder(taskTitle: String, due: Date) async {
        let startAtIso = Self.isoTimestampString(from: due)
        let req = CreateHomeEventRequest(
            eventType: "maintenance",
            title: taskTitle,
            startAt: startAtIso,
            description: "Maintenance reminder",
            endAt: nil,
            locationNotes: nil,
            recurrenceRule: nil,
            assignedTo: nil,
            alertsEnabled: true
        )
        do {
            let _: HomeEventResponse = try await api.request(
                HomesEndpoints.createHomeEvent(homeId: homeId, request: req)
            )
        } catch {
            // Intentionally swallowed — calendar reminder is best-effort.
        }
    }

    private func persistExtras(for taskId: String) {
        draftStore.upsert(extras, for: taskId)
    }

    /// The entry as it is typed, as its page will show it (`LogMaintenancePreview`); nil until the one being edited is
    /// read. A new entry is work that is done. An edited one keeps its status, and the day it was done unless another is
    /// picked: work that is only planned has none, though the form has a day in its field. Its next day stays too when it is
    /// switched off, since an edit doesn't send that.
    var entryAsTyped: MaintenanceTaskDTO? {
        guard hasLoadedExisting else { return nil }
        let hasReceipt = receiptChanged ? receipt != nil : existingReceiptId != nil
        let contact = performerContact.trimmingCharacters(in: .whitespaces)
        return MaintenanceTaskDTO(
            id: "entry-as-typed",
            homeId: homeId,
            task: title.trimmingCharacters(in: .whitespaces),
            notes: notes.trimmingCharacters(in: .whitespacesAndNewlines),
            category: category.rawValue,
            // An edit that leaves it alone doesn't send it, so it stays as it was saved.
            performerContact: performerContact == initial.performerContact && performedBy == initial.performedBy
                ? saved?.performerContact
                : (performedBy == .contractor ? contact : nil),
            vendor: vendorEncoding(currentSnapshot()),
            cost: Self.parseCost(costText),
            recurrence: recurrence.rawValue,
            dueDate: nextDueEnabled ? Self.isoDayString(from: nextDueDate) : saved?.dueDate,
            performedAt: saved != nil && dateCompleted == initial.dateCompleted
                ? saved?.performedAt
                : Self.isoTimestampString(from: dateCompleted),
            status: saved?.status ?? "completed",
            documentId: hasReceipt ? "receipt" : nil
        )
    }

    /// What the server doesn't keep of the entry: who did it, beyond the name.
    var extras: MaintenanceDraft {
        MaintenanceDraft(
            category: category,
            performedBy: performedBy,
            performerName: performerName.trimmingCharacters(in: .whitespaces),
            performerContact: performerContact.trimmingCharacters(in: .whitespaces),
            notes: notes.trimmingCharacters(in: .whitespaces),
            photos: [],
            receipt: nil
        )
    }

    private func vendorEncoding(_ snapshot: Snapshot) -> String? {
        let trimmed = snapshot.performerName.trimmingCharacters(in: .whitespaces)
        switch snapshot.performedBy {
        case .self: return nil
        case .member, .contractor:
            return trimmed.isEmpty ? nil : trimmed
        }
    }

    private func currentSnapshot() -> Snapshot {
        Snapshot(
            category: category,
            title: title,
            dateCompleted: dateCompleted,
            performedBy: performedBy,
            performerName: performerName,
            performerContact: performerContact,
            costText: costText,
            notes: notes,
            photos: photos,
            receipt: receipt,
            nextDueEnabled: nextDueEnabled,
            nextDueDate: nextDueDate,
            recurrence: recurrence
        )
    }

    // MARK: - Formatters

    static func parseCost(_ text: String) -> Decimal? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              trimmed.range(
                  of: #"^\$?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)?(?:\.[0-9]{1,2})?$"#,
                  options: .regularExpression
              ) != nil,
              let value = Decimal(
                  string: trimmed.replacingOccurrences(of: "$", with: "")
                      .replacingOccurrences(of: ",", with: ""),
                  locale: Locale(identifier: "en_US_POSIX")
              ),
              value >= 0, value < 10_000_000_000 else { return nil }
        return value
    }

    static func format(cost: Decimal?) -> String {
        guard let cost else { return "" }
        let n = NSDecimalNumber(decimal: cost)
        if n.doubleValue.truncatingRemainder(dividingBy: 1) == 0 {
            return String(format: "%.0f", n.doubleValue)
        }
        return String(format: "%.2f", n.doubleValue)
    }

    static func isoDayString(from date: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }

    static func isoTimestampString(from date: Date) -> String {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f.string(from: date)
    }

    static func parsePerformedDate(dto: MaintenanceTaskDTO?) -> Date? {
        guard let iso = dto?.performedAt ?? dto?.updatedAt ?? dto?.createdAt else { return nil }
        return MaintenanceListViewModel.parseDate(iso)
    }

    static func inferPerformedBy(vendor: String?, stored: MaintenanceDraft? = nil) -> MaintenancePerformedBy {
        if let stored {
            let storedVendor = stored.performedBy == .self ? "" : stored.performerName.trimmingCharacters(in: .whitespaces)
            if storedVendor == (vendor?.trimmingCharacters(in: .whitespaces) ?? "") {
                return stored.performedBy
            }
        }
        guard let vendor, !vendor.trimmingCharacters(in: .whitespaces).isEmpty else {
            return .self
        }
        return .contractor
    }
}

/// Repeat cadence — wraps the four backend-accepted recurrence strings
/// plus a `none` (one-time) value so the segmented control has a
/// clear "no recurrence" option.
public enum MaintenanceRecurrence: String, CaseIterable, Sendable, Hashable {
    case none = "one_time"
    case monthly
    case quarterly
    case yearly

    public init?(raw: String?) {
        guard let raw else { return nil }
        switch raw {
        case "one_time": self = .none
        case "monthly": self = .monthly
        case "quarterly": self = .quarterly
        case "yearly": self = .yearly
        default: return nil
        }
    }

    public var label: String {
        switch self {
        case .none: "None"
        case .monthly: "Monthly"
        case .quarterly: "Quarterly"
        case .yearly: "Yearly"
        }
    }
}
