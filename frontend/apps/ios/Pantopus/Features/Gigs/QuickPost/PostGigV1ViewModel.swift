//
//  PostGigV1ViewModel.swift
//  Pantopus
//
//  A13.8 — legacy single-screen gig composer. `submit()` posts the form to
//  `POST /api/gigs` (`GigsEndpoints.create`) — the same create path the V2
//  "Magic" composer (`GigComposeViewModel`) and the gigs feed use. The V2
//  `/api/gigs/magic-*` draft flow is separate and untouched here.
//
//  Phase 4 (A13.8 polish): photos ride the real `POST /api/files/upload`
//  pipeline (per-tile uploading / failed-retry / uploaded states, same
//  mechanism as the V2 wizard's P15.5 handling), and an optional
//  `editGigId` flips the screen into edit mode — `GET /api/gigs/:id`
//  prefills every field and submit goes to `PATCH /api/gigs/:id`.
//

import Foundation
import Observation

// swiftlint:disable file_length

public enum PostGigV1PriceType: String, CaseIterable, Identifiable, Sendable {
    case flat
    case hourly
    case free

    public var id: String {
        rawValue
    }

    public var label: String {
        switch self {
        case .flat: "Flat"
        case .hourly: "Hourly"
        // Posts `pay_type` "offers" with price 0: helpers suggest a price.
        case .free: "Open to offers"
        }
    }

    public var unitLabel: String? {
        switch self {
        case .flat: "flat"
        case .hourly: "/ hr"
        case .free: nil
        }
    }
}

/// One photo tile riding the real upload pipeline
/// (`POST /api/files/upload`, field `file`, `file_type: "gig_photo"`).
/// The raw bytes back the grid thumbnail; `status` drives the per-tile
/// spinner / retry / uploaded chrome. Edit-mode prefill rehydrates tiles
/// from the gig's stored `attachments` (URL only, no bytes).
public struct PostGigV1Photo: Identifiable, Equatable, Sendable {
    public enum Status: Equatable, Sendable {
        case uploading
        case failed
        case uploaded(url: String)
    }

    public let id: String
    public let imageData: Data
    public var status: Status

    public init(id: String, imageData: Data = Data(), status: Status) {
        self.id = id
        self.imageData = imageData
        self.status = status
    }

    public var uploadedURL: String? {
        if case let .uploaded(url) = status { return url }
        return nil
    }
}

/// `cancellation_policy` — the three values `createGigSchema` /
/// `updateGigSchema` accept (`backend/routes/gigs.js:438` / `:649`).
/// Labels + blurbs mirror the backend's `CANCELLATION_POLICIES` table
/// (`gigs.js:541`) so the picker states the real rule.
public enum PostGigV1CancellationPolicy: String, CaseIterable, Identifiable, Sendable {
    case flexible
    case standard
    case strict

    public var id: String {
        rawValue
    }

    public var label: String {
        switch self {
        case .flexible: "Flexible"
        case .standard: "Standard"
        case .strict: "Strict"
        }
    }

    public var blurb: String {
        switch self {
        case .flexible: "Free cancellation anytime before work starts."
        case .standard: "Free within 1 hour of acceptance. After that, 5% fee."
        case .strict: "Free within 10 minutes of acceptance. 10% fee after."
        }
    }
}

/// One errand / shopping line item (`Gig.items` jsonb). Mirrors RN's
/// `TaskItem` (`gig/_components/useGigForm.ts:68`).
public struct PostGigV1Item: Identifiable, Equatable, Sendable {
    public let id: String
    public var name: String
    public var notes: String
    public var budgetCap: String
    public var preferredStore: String

    public init(
        id: String = UUID().uuidString,
        name: String = "",
        notes: String = "",
        budgetCap: String = "",
        preferredStore: String = ""
    ) {
        self.id = id
        self.name = name
        self.notes = notes
        self.budgetCap = budgetCap
        self.preferredStore = preferredStore
    }

    public var isEmpty: Bool {
        name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && notes.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && budgetCap.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && preferredStore.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
}

/// The address a task is posted at: a suggestion resolved by
/// `POST /api/geo/resolve`, or (edit mode) the task's own stored point.
public struct PostGigV1Place: Equatable, Sendable {
    public let address: String
    public let latitude: Double
    public let longitude: Double
    public let city: String?
    public let state: String?
    public let zip: String?

    public init(
        address: String,
        latitude: Double,
        longitude: Double,
        city: String? = nil,
        state: String? = nil,
        zip: String? = nil
    ) {
        self.address = address
        self.latitude = latitude
        self.longitude = longitude
        self.city = city
        self.state = state
        self.zip = zip
    }
}

public struct PostGigV1Form: Equatable, Sendable {
    public var category: GigsCategory
    /// A new task: the price step both composers share.
    public var pricing: GigPriceChoice
    /// Edit only: how the task's price works, as the server says it. An older-bidding task keeps its price type.
    public var storedStyle: GigPriceStyle?
    /// Edit only: the task's category as stored. An edit keeps it unless
    /// the owner picks a new one; one these chips don't list (web has
    /// more, e.g. "Other") shows by name with no chip selected.
    public var storedCategory: String?
    public var title: String
    public var description: String
    public var priceType: PostGigV1PriceType
    public var scheduledAt: Date
    public var location: String
    /// Set once the location text is a picked suggestion (or the edited
    /// task's unchanged address); typing clears it.
    public var place: PostGigV1Place?
    public var photos: [PostGigV1Photo]
    /// A13.8 P5 — the fields RN's editor has always carried.
    public var cancellationPolicy: PostGigV1CancellationPolicy
    public var isUrgent: Bool
    /// Comma-separated, exactly like RN's single text input.
    public var tags: String
    /// Optional "must be done by" date (`deadline`). `nil` → omitted.
    public var deadline: Date?
    /// Hours, free-text so an empty field means "omit".
    public var estimatedDuration: String
    public var items: [PostGigV1Item]
    /// What the job must include (`gig_scope`), and the category it was chosen for; nil until the list was read.
    public var requirements: [GigRequirementChoice]?
    public var requirementsCategory: String?

    public init(
        category: GigsCategory = .all,
        title: String = "",
        description: String = "",
        price: String = "",
        priceType: PostGigV1PriceType = .flat,
        scheduledAt: Date = Date().addingTimeInterval(86400),
        location: String = "",
        place: PostGigV1Place? = nil,
        photos: [PostGigV1Photo] = [],
        cancellationPolicy: PostGigV1CancellationPolicy = .standard,
        isUrgent: Bool = false,
        tags: String = "",
        deadline: Date? = nil,
        estimatedDuration: String = "",
        items: [PostGigV1Item] = []
    ) {
        self.category = category
        pricing = GigPriceChoice(price: price)
        self.title = title
        self.description = description
        self.priceType = priceType
        self.scheduledAt = scheduledAt
        self.location = location
        self.place = place
        self.photos = photos
        self.cancellationPolicy = cancellationPolicy
        self.isUrgent = isUrgent
        self.tags = tags
        self.deadline = deadline
        self.estimatedDuration = estimatedDuration
        self.items = items
    }

    public var price: String {
        get { pricing.price }
        set { pricing.price = newValue }
    }

    /// Who names the price of a new task: the poster's choice, else quotes for licensed work and a set price for the rest.
    public var newStyle: GigPriceStyle {
        pricing.style ?? (GigComposeCategory.from(rawKey: category.rawValue)?.isLicensedWork == true ? .quotes : .setPrice)
    }

    /// Tags the backend will accept: trimmed, non-empty, capped at the
    /// schema's five (`Joi.array().max(5)`).
    public var parsedTags: [String] {
        // `trimmingCharacters` already yields `String`, so a trailing
        // `.map(String.init)` would be both redundant and ambiguous.
        let trimmed = tags
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        return Array(trimmed.prefix(PostGigV1SampleData.maxTags))
    }

    /// RN keeps only items with a name (`useGigForm.ts:346`).
    public var validItems: [PostGigV1Item] {
        items.filter { !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    public var hasAnyInput: Bool {
        category != .all ||
            !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            !description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            pricing != GigPriceChoice() ||
            priceType != .flat ||
            !location.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            !photos.isEmpty ||
            cancellationPolicy != .standard ||
            isUrgent ||
            !tags.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            deadline != nil ||
            !estimatedDuration.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            items.contains { !$0.isEmpty }
    }
}

public enum PostGigV1Field: String, Sendable {
    case category
    case title
    case description
    case price
    case card
    case dateTime
    case location
    case estimatedDuration
}

public struct PostGigV1ValidationError: Identifiable, Equatable, Sendable {
    public let field: PostGigV1Field
    public let message: String

    public var id: String {
        field.rawValue
    }
}

public enum PostGigV1LoadState: Equatable, Sendable {
    case loading
    case empty
    case ready
    case error(String)
}

public struct PostGigV1State: Equatable, Sendable {
    public var loadState: PostGigV1LoadState
    public var form: PostGigV1Form
    public var validationErrors: [PostGigV1ValidationError]
    public var isSubmitting: Bool
    public var postedGigId: String?

    public init(
        loadState: PostGigV1LoadState = .ready,
        form: PostGigV1Form = PostGigV1Form(),
        validationErrors: [PostGigV1ValidationError] = [],
        isSubmitting: Bool = false,
        postedGigId: String? = nil
    ) {
        self.loadState = loadState
        self.form = form
        self.validationErrors = validationErrors
        self.isSubmitting = isSubmitting
        self.postedGigId = postedGigId
    }
}

struct TaskInsightEdit: Identifiable {
    let id: String
    let poster: String
    let session: Int

    @MainActor var isCurrent: Bool {
        LaunchFeatures.openGigs && AuthManager.shared.requestSessionGeneration == session
            && GigDetailViewModel.currentSignedInUserId() == poster
    }

    var dispatchGuard: @MainActor @Sendable () throws -> Void {
        { guard isCurrent else { throw CancellationError() } }
    }
}

@Observable
@MainActor
public final class PostGigV1ViewModel {
    public private(set) var state: PostGigV1State

    private let api: APIClient
    private let uploader: MultipartUploader
    private let referenceNow: Date?

    /// The price step's typical range and saved cards.
    let priceStep: GigPriceStepModel
    /// What a job of the form's category can include (`gig_scope`).
    let includes: GigRequirementList
    /// The edited task's own time window, which moves with its start.
    private var loadedWindow: (start: Date, end: Date)?

    /// When set the screen is the "Edit gig" surface: `load()` prefills
    /// from `GET /api/gigs/:id` and `submit()` goes to `PATCH`.
    public let editGigId: String?
    private var insightEdit: TaskInsightEdit?
    private var quietEditVersion: String?

    convenience init(editFromInsights task: TaskInsightEdit) {
        self.init(editGigId: task.id)
        insightEdit = task
    }

    /// One-shot guard around the edit-mode prefill fetch.
    private var editLoaded = false

    /// Keep the first read. Moving a task must not send the form’s defaults over its original terms.
    private var loadedForm: PostGigV1Form?
    private var additionalPhotos: [String] = []

    /// Address suggestions for the location field (`GET /api/geo/autocomplete`).
    public private(set) var addressSuggestions: [GeoSuggestion] = []
    /// The person's own home's point, for nearby address suggestions; a search never waits for it.
    private let addressSearchArea = HomeSearchArea()
    public private(set) var isFindingAddress = false
    public private(set) var addressSearchError: String?
    private var addressTask: Task<Void, Never>?
    private var addressRevision = 0

    /// In-flight photo uploads keyed by photo id.
    private var uploadTasks: [String: Task<Void, Never>] = [:]

    /// Public entry point — carries no `APIClient` (the client and `.shared`
    /// are module-internal) so views / previews / sample data construct the
    /// composer without referencing it.
    public convenience init(
        initialState: PostGigV1State = PostGigV1State(),
        referenceNow: Date? = nil,
        editGigId: String? = nil
    ) {
        self.init(
            api: .shared,
            initialState: initialState,
            referenceNow: referenceNow,
            editGigId: editGigId
        )
    }

    /// Designated init — module-internal because `APIClient` is. Tests
    /// inject a stubbed client + uploader here.
    init(
        api: APIClient,
        uploader: MultipartUploader = .shared,
        initialState: PostGigV1State = PostGigV1State(),
        referenceNow: Date? = nil,
        editGigId: String? = nil
    ) {
        self.api = api
        self.uploader = uploader
        priceStep = GigPriceStepModel(api: api)
        includes = GigRequirementList(api: api)
        state = initialState
        self.referenceNow = referenceNow
        self.editGigId = editGigId
        if editGigId != nil {
            state.loadState = .loading
        }
    }

    public var isEditMode: Bool {
        editGigId != nil
    }

    /// Top-bar title — "Post gig" for create, "Edit gig" for edit.
    public var screenTitle: String {
        isEditMode ? "Edit gig" : "Post gig"
    }

    /// Right-action CTA label — "Post" for create, "Save" for edit.
    public var commitLabel: String {
        isEditMode ? "Save" : "Post"
    }

    /// True while any photo upload is still in flight — gates the
    /// Post / Save CTA so a half-uploaded gig can't ship.
    public var hasUploadsInFlight: Bool {
        state.form.photos.contains { $0.status == .uploading }
    }

    /// Something is in the form that closing would lose: also while a photo is on its way up, or after a save that failed.
    /// Not while the task is being saved: the save goes on when the form closes.
    public var hasUnsavedInput: Bool {
        !state.isSubmitting && (isEditMode ? hasEdits : state.form.hasAnyInput || !state.validationErrors.isEmpty)
    }

    private var hasEdits: Bool {
        guard var loadedForm else { return false }
        // Loading the category’s available requirements is not an edit.
        loadedForm.requirementsCategory = state.form.requirementsCategory
        return loadedForm != state.form
    }

    public var canAttemptSubmit: Bool {
        guard state.loadState == .ready, !state.isSubmitting, !hasUploadsInFlight else { return false }
        if let task = insightEdit {
            guard task.isCurrent, quietEditVersion != nil, state.form.photos.allSatisfy({ $0.uploadedURL != nil }) else { return false }
        }
        return !isEditMode || hasEdits
    }

    /// Edit mode: fetch the gig and prefill every field. Create mode:
    /// no-op (the form starts ready).
    public func load() async {
        guard let editGigId, !editLoaded, insightEdit?.isCurrent != false else { return }
        state.loadState = .loading
        do {
            let response: GigDetailResponse = try await api.request(
                GigsEndpoints.detail(id: editGigId, dispatchGuard: insightEdit?.dispatchGuard)
            )
            if let task = insightEdit, !loadQuietVersion(response.gig, task: task) { return }
            prefill(from: response.gig)
            editLoaded = true
            state.loadState = .ready
        } catch {
            let message = (error as? APIError)?.errorDescription ?? "Couldn't load this gig. Please try again."
            state.loadState = .error(message)
        }
    }

    public func retry() {
        if isEditMode, !editLoaded {
            // An initial read failed or the server refused a stale edit. Start from the latest saved task.
            Task { await load() }
        } else {
            state.loadState = .ready
        }
    }

    public func startFromEmpty() {
        state = PostGigV1State(form: PostGigV1Form())
    }

    public func seedFilledSample() {
        state = PostGigV1State(form: PostGigV1SampleData.filledForm)
    }

    public func updateCategory(_ category: GigsCategory) {
        state.form.category = category
    }

    /// What must the job include: the list for the form's category, with what its words name ticked the first time.
    func readIncludes() async {
        guard GigScopeFlags.shared.isOn, state.loadState == .ready, let category = includesCategory else { return }
        let form = state.form
        await includes.read(category: category, text: "\(form.title)\n\(form.description)")
        guard includes.category == category, includes.answer != nil, state.form.requirementsCategory != category else { return }
        state.form.requirementsCategory = category
        if isEditMode {
            // A task that is up gets nothing it wasn't given: only what the new category doesn't have goes.
            let known = Set(includes.items.map(\.key))
            state.form.requirements = state.form.requirements?.filter { known.contains($0.key) }
        } else {
            state.form.requirements = includes.picked
        }
    }

    func updateRequirements(_ chosen: [GigRequirementChoice]) {
        state.form.requirements = chosen
        state.form.requirementsCategory = includesCategory
    }

    /// The category as the server's lists name it.
    var includesCategory: String? {
        let form = state.form
        if form.category == .all { return form.storedCategory }
        return GigComposeCategory.from(rawKey: form.category.rawValue)?.backendLabel
    }

    /// What is sent: left out while the switch is off, for a task from before the list that nobody gave one, or unread.
    private func requirements(from form: PostGigV1Form) -> [GigRequirementChoice]? {
        guard GigScopeFlags.shared.isOn, form.requirementsCategory == includesCategory else { return nil }
        return form.requirements
    }

    public func updateTitle(_ title: String) {
        state.form.title = title
    }

    public func updateDescription(_ description: String) {
        state.form.description = String(description.prefix(PostGigV1SampleData.descriptionMaxLength))
    }

    public func updatePrice(_ price: String) {
        let filtered = price.filter { $0.isNumber || $0 == "." }
        state.form.price = filtered
    }

    /// A new task's price step.
    public func updatePricing(_ choice: GigPriceChoice) {
        state.form.pricing = choice
        updatePrice(choice.price)
    }

    public func updatePriceType(_ priceType: PostGigV1PriceType) {
        state.form.priceType = priceType
        if priceType == .free {
            state.form.price = ""
        }
    }

    public func updateScheduledAt(_ date: Date) {
        if insightEdit != nil, let window = loadedWindow, let original = loadedForm?.deadline,
           abs(original.timeIntervalSince(window.end)) < 60, let deadline = state.form.deadline {
            let length = window.end.timeIntervalSince(window.start)
            if abs(deadline.timeIntervalSince(state.form.scheduledAt) - length) < 60 {
                state.form.deadline = date.addingTimeInterval(length)
            }
        }
        state.form.scheduledAt = date
    }

    // MARK: - A13.8 P5 — the rest of RN's editable field set

    public func updateCancellationPolicy(_ policy: PostGigV1CancellationPolicy) {
        state.form.cancellationPolicy = policy
    }

    public func updateIsUrgent(_ isUrgent: Bool) {
        state.form.isUrgent = isUrgent
    }

    public func updateTags(_ tags: String) {
        state.form.tags = tags
    }

    public func updateDeadline(_ deadline: Date?) {
        state.form.deadline = deadline
    }

    public func updateEstimatedDuration(_ hours: String) {
        state.form.estimatedDuration = hours.filter { $0.isNumber || $0 == "." }
    }

    public func addItem() {
        guard state.form.items.count < PostGigV1SampleData.maxItems else { return }
        state.form.items.append(PostGigV1Item())
    }

    /// Replace one item in place (the view hands back a mutated copy).
    public func updateItem(_ item: PostGigV1Item) {
        guard let index = state.form.items.firstIndex(where: { $0.id == item.id }) else { return }
        state.form.items[index] = item
    }

    public func removeItem(id: String) {
        state.form.items.removeAll { $0.id == id }
    }

    // MARK: - Photo uploads (same pipeline as the V2 wizard's P15.5)

    /// Add a picked photo and immediately upload it in the background.
    /// Caps the grid at `PostGigV1SampleData.maxPhotos` — extra calls
    /// are ignored. The first photo is the gig's cover.
    public func addPhotoData(_ data: Data) {
        guard insightEdit?.isCurrent != false, state.form.photos.count < PostGigV1SampleData.maxPhotos, !data.isEmpty else { return }
        let photo = PostGigV1Photo(id: UUID().uuidString, imageData: data, status: .uploading)
        state.form.photos.append(photo)
        startUpload(photoId: photo.id)
    }

    /// Tap-to-retry on a failed tile.
    public func retryUpload(id: String) {
        guard let index = state.form.photos.firstIndex(where: { $0.id == id }),
              state.form.photos[index].status == .failed else { return }
        state.form.photos[index].status = .uploading
        startUpload(photoId: id)
    }

    /// Remove a photo (any state). Cancels an in-flight upload.
    public func removePhoto(id: String) {
        uploadTasks[id]?.cancel()
        uploadTasks[id] = nil
        state.form.photos.removeAll { $0.id == id }
    }

    private func startUpload(photoId: String) {
        uploadTasks[photoId] = Task { [weak self] in
            await self?.performUpload(photoId: photoId)
        }
    }

    /// Push one photo through `POST /api/files/upload` (field `file`,
    /// `file_type: "gig_photo"` — the V2 wizard's exact mechanism). The
    /// resulting URL rides the create/update body's `attachments`.
    func performUpload(photoId: String) async {
        guard insightEdit?.isCurrent != false, let photo = state.form.photos.first(where: { $0.id == photoId }) else { return }
        do {
            let response = try await uploader.uploadFile(
                .photo(photo.imageData, name: "gig-\(photoId.prefix(6))"),
                formFields: ["file_type": "gig_photo"]
            )
            guard insightEdit?.isCurrent != false, let index = state.form.photos.firstIndex(where: { $0.id == photoId }) else { return }
            state.form.photos[index].status = .uploaded(url: response.file.url)
        } catch {
            guard let index = state.form.photos.firstIndex(where: { $0.id == photoId }) else { return }
            state.form.photos[index].status = .failed
        }
    }

    #if DEBUG
    /// Test hook — wait for every kicked upload task to settle.
    func awaitUploadsForTesting() async {
        for task in uploadTasks.values {
            await task.value
        }
    }
    #endif

    // MARK: - Submit

    /// Validate, then create (`POST /api/gigs`) or — in edit mode —
    /// update (`PATCH /api/gigs/:id`) the gig. On success the
    /// backend-issued gig id is stored in `state.postedGigId` and
    /// returned so the caller can route to the task; on failure the
    /// message surfaces via `loadState = .error(_)` and `retry()`
    /// restores the form unless a refused edit requires a fresh read.
    @discardableResult
    public func submit() async -> String? {
        guard canAttemptSubmit else { return nil }
        let errors = validate(form: state.form)
        guard errors.isEmpty, let place = state.form.place else {
            state.validationErrors = errors
            return nil
        }
        state.validationErrors = []
        state.isSubmitting = true
        defer { state.isSubmitting = false }
        do {
            let response: CreateGigResponse = if let editGigId {
                try await api.request(
                    GigsEndpoints.update(
                        id: editGigId,
                        body: buildUpdateBody(from: state.form, place: place),
                        dispatchGuard: insightEdit?.dispatchGuard
                    )
                )
            } else {
                try await GigAdultAsk.send(
                    GigsEndpoints.create(buildCreateBody(from: state.form, place: place)),
                    api: api
                )
            }
            if let task = insightEdit {
                guard task.isCurrent else { return nil }
                guard response.gig.id == task.id else { throw APIError.invalidResponse }
            }
            state.postedGigId = response.gig.id
            return response.gig.id
        } catch {
            guard insightEdit?.isCurrent != false else { return nil }
            if insightEdit != nil, let failure = error as? APIError, requiresReload(failure) {
                editLoaded = false
                quietEditVersion = nil
                let reason = failure.errorDescription ?? "This task changed."
                state.loadState = .error("\(reason) Retry reloads the task and discards your unsaved edits.")
                return nil
            }
            let fallback = isEditMode
                ? "Couldn't save your changes. Please try again."
                : "Couldn't post your task. Please try again."
            let message = (error as? APIError)?.errorDescription ?? fallback
            state.loadState = .error(message)
            return nil
        }
    }

    public func error(for field: PostGigV1Field) -> String? {
        state.validationErrors.first { $0.field == field }?.message
    }

    public func dateLabel(for date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "EEE, MMM d · h:mm a"
        return formatter.string(from: date)
    }
}

// MARK: - Location field: address suggestions

public extension PostGigV1ViewModel {
    /// Typing replaces the picked address, so the task needs a suggestion
    /// again. Searches as Add Home does: 3+ characters after a 300 ms pause,
    /// since every lookup is a billed geocoding call.
    func updateLocation(_ location: String) {
        guard location != state.form.location else { return }
        state.form.location = location
        if let loadedPlace = loadedForm?.place, location == loadedPlace.address {
            state.form.place = loadedPlace
            cancelAddressSearch()
            return
        }
        state.form.place = nil
        searchAddresses(for: location)
    }

    func retryAddressSearch() {
        searchAddresses(for: state.form.location)
    }

    /// Resolve a picked suggestion (`POST /api/geo/resolve`) into the
    /// point and city/state/zip the task is saved with.
    func selectAddress(_ suggestion: GeoSuggestion) {
        guard addressSuggestions.contains(suggestion) else { return }
        cancelAddressSearch(keepingSuggestions: true)
        let revision = addressRevision
        isFindingAddress = true
        addressTask = Task {
            defer { if addressRevision == revision { isFindingAddress = false } }
            do {
                let response: GeoResolveResponse = try await api.request(
                    GeoEndpoints.resolve(suggestionId: suggestion.suggestionId)
                )
                guard addressRevision == revision else { return }
                let normalized = response.normalized
                guard let latitude = normalized.latitude, let longitude = normalized.longitude,
                      !(latitude == 0 && longitude == 0) else { throw APIError.invalidResponse }
                let street = normalized.address?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                state.form.place = PostGigV1Place(
                    address: street.isEmpty ? suggestion.label : street,
                    latitude: latitude,
                    longitude: longitude,
                    city: normalized.city,
                    state: normalized.state,
                    zip: normalized.zipcode
                )
                state.form.location = suggestion.label
                state.validationErrors.removeAll { $0.field == .location }
                addressSuggestions = []
            } catch is CancellationError {
                return
            } catch {
                guard addressRevision == revision else { return }
                addressSearchError = "Couldn't load that address. Try again."
            }
        }
    }

    private func searchAddresses(for text: String) {
        cancelAddressSearch()
        let query = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard query.count >= 3 else { return }
        let revision = addressRevision
        isFindingAddress = true
        // Nearby first: the person's own home's area (founder 2026-11-17), looked up beside the search.
        addressSearchArea.find()
        addressTask = Task {
            defer { if addressRevision == revision { isFindingAddress = false } }
            do {
                try await Task.sleep(for: .milliseconds(300))
                let response: GeoAutocompleteResponse = try await api.request(
                    GeoEndpoints.autocomplete(query: query, near: addressSearchArea.point)
                )
                guard addressRevision == revision else { return }
                addressSuggestions = response.suggestions
                if response.suggestions.isEmpty {
                    addressSearchError = "No matching addresses. Try a more complete address."
                }
            } catch is CancellationError {
                return
            } catch {
                guard addressRevision == revision else { return }
                addressSearchError = "Address search is unavailable. Try again."
            }
        }
    }

    private func cancelAddressSearch(keepingSuggestions: Bool = false) {
        addressRevision += 1
        addressTask?.cancel()
        addressTask = nil
        isFindingAddress = false
        addressSearchError = nil
        if !keepingSuggestions { addressSuggestions = [] }
    }
}

// MARK: - Body building, validation, edit prefill

extension PostGigV1ViewModel {
    /// Editing: pay-type maps flat→`fixed`, hourly→`hourly`, free→`offers` with a
    /// true `price: 0` — the backend schema accepts zero
    /// (`Joi.number().min(0)`, `backend/routes/gigs.js:428`).
    private func payTypeAndPrice(from form: PostGigV1Form) -> (payType: String, price: Double) {
        let trimmedPrice = Double(form.price.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
        switch form.priceType {
        case .flat:
            return ("fixed", trimmedPrice > 0 ? trimmedPrice : 1)
        case .hourly:
            return ("hourly", trimmedPrice > 0 ? trimmedPrice : 1)
        case .free:
            return ("offers", 0)
        }
    }

    private func uploadedAttachmentURLs(from form: PostGigV1Form) -> [String] {
        form.photos.compactMap(\.uploadedURL)
    }

    /// The picked address as the `custom` location the gig routes take.
    private static func gigLocation(_ place: PostGigV1Place) -> CreateGigLocation {
        CreateGigLocation(
            mode: "custom",
            latitude: place.latitude,
            longitude: place.longitude,
            address: place.address,
            city: place.city,
            state: place.state,
            zip: place.zip
        )
    }

    /// Map the V1 form onto the `POST /api/gigs` body. The location is the
    /// picked suggestion's point, so neighbors near that address see the task.
    private func buildCreateBody(from form: PostGigV1Form, place: PostGigV1Place) -> CreateGigBody {
        let style = form.newStyle
        let attachments = uploadedAttachmentURLs(from: form)
        let tags = form.parsedTags
        let items = form.validItems
        return CreateGigBody(
            title: form.title.trimmingCharacters(in: .whitespacesAndNewlines),
            description: form.description.trimmingCharacters(in: .whitespacesAndNewlines),
            category: form.categoryForBody,
            // Quotes have no price of the poster's.
            price: style.hasPostersPrice ? form.pricing.amount ?? 0 : 0,
            payType: style.payType,
            scheduleType: "scheduled",
            scheduledStart: ISO8601DateFormatter().string(from: form.scheduledAt),
            taskFormat: nil,
            attachments: attachments.isEmpty ? nil : attachments,
            // RN only sends these when the user filled them in
            // (`useGigForm.ts:331-349`); `cancellation_policy` always rides.
            deadline: form.deadline.map { ISO8601DateFormatter().string(from: $0) },
            cancellationPolicy: form.cancellationPolicy.rawValue,
            isUrgent: form.isUrgent ? true : nil,
            tags: tags.isEmpty ? nil : tags,
            estimatedDuration: form.pricing.length?.hours,
            items: items.isEmpty ? nil : items.map(Self.itemDTO),
            engagementMode: style.engagementMode,
            holdPaymentMethodId: style == .needNow ? form.pricing.cardId : nil,
            location: Self.gigLocation(place),
            requirements: requirements(from: form)
        )
    }

    private static func durationHours(_ text: String) -> Double? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let value = Double(trimmed), value > 0 else { return nil }
        return value
    }

    private static func itemDTO(_ item: PostGigV1Item) -> GigItemDTO {
        func clean(_ text: String) -> String? {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? nil : trimmed
        }
        return GigItemDTO(
            name: clean(item.name),
            notes: clean(item.notes),
            budgetCap: clean(item.budgetCap),
            preferredStore: clean(item.preferredStore)
        )
    }

    /// The editor caps the description and displays a default day even for flexible tasks.
    /// A legacy offer can have a nonzero budget. Send changes only, keeping the original values otherwise.
    private func buildUpdateBody(from form: PostGigV1Form, place: PostGigV1Place) -> UpdateGigBody {
        let pay = payTypeAndPrice(from: form)
        let description = form.description.trimmingCharacters(in: .whitespacesAndNewlines)
        let changedPay = loadedForm?.priceType != form.priceType || loadedForm?.price != form.price
        let moved = loadedForm?.scheduledAt != form.scheduledAt
        // Another start takes the rest of the time with it, or helpers would be offered hours of the old day.
        let window = moved && (insightEdit != nil || GigScopeFlags.shared.isOn) ? loadedWindow.flatMap { window in
            window.start == form.scheduledAt ? nil : (start: form.scheduledAt, length: window.end.timeIntervalSince(window.start))
        } : nil
        // A task that closed with its window closes with it on the new day too.
        let isWindowsEnd = insightEdit == nil && window != nil &&
            loadedWindow.map { abs($0.end.timeIntervalSince(form.deadline ?? .distantPast)) < 60 } == true
        let closes = isWindowsEnd ? window.map { $0.start.addingTimeInterval($0.length) } : form.deadline
        return UpdateGigBody(
            title: loadedForm?.title == form.title ? nil : form.title.trimmingCharacters(in: .whitespacesAndNewlines),
            description: loadedForm?.description == form.description ? nil : description,
            category: loadedForm?.categoryForBody == form.categoryForBody ? nil : form.categoryForBody,
            price: changedPay ? pay.price : nil,
            payType: changedPay ? pay.payType : nil,
            scheduleType: moved ? "scheduled" : nil,
            scheduledStart: moved ? ISO8601DateFormatter().string(from: form.scheduledAt) : nil,
            attachments: loadedForm?.photos == form.photos ? nil : uploadedAttachmentURLs(from: form) + additionalPhotos,
            deadline: loadedForm?.deadline == closes ? nil : closes.map { ISO8601DateFormatter().string(from: $0) },
            cancellationPolicy: loadedForm?.cancellationPolicy == form.cancellationPolicy ? nil : form.cancellationPolicy.rawValue,
            isUrgent: loadedForm?.isUrgent == form.isUrgent ? nil : form.isUrgent,
            tags: loadedForm?.tags == form.tags ? nil : form.parsedTags,
            estimatedDuration: loadedForm?.estimatedDuration == form.estimatedDuration ? nil : Self.durationHours(form.estimatedDuration),
            items: loadedForm?.items == form.items ? nil : form.validItems.map(Self.itemDTO),
            location: place == loadedForm?.place ? nil : Self.gigLocation(place),
            requirements: loadedForm?.requirements == form.requirements ? nil : requirements(from: form),
            timeWindowStart: window.map { DealTimes.iso($0.start) },
            timeWindowEnd: window.map { DealTimes.iso($0.start.addingTimeInterval($0.length)) },
            quietEditVersion: quietEditVersion,
            clearDeadline: loadedForm?.deadline != nil && closes == nil,
            clearDuration: loadedForm?.estimatedDuration.isEmpty == false &&
                form.estimatedDuration.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        )
    }

    private func validate(form: PostGigV1Form) -> [PostGigV1ValidationError] {
        var errors: [PostGigV1ValidationError] = []
        if form.category == .all, form.storedCategory == nil {
            errors.append(.init(field: .category, message: "Choose a category."))
        }
        if form.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            errors.append(.init(field: .title, message: "Title is required."))
        }
        // An older description may be shorter than this editor accepts. An unchanged one stays on the server.
        let keepsDescription = insightEdit != nil && loadedForm?.description == form.description
        if !keepsDescription,
           form.description.trimmingCharacters(in: .whitespacesAndNewlines).count < PostGigV1SampleData.descriptionMinLength {
            errors.append(.init(
                field: .description,
                message: "Description must be at least \(PostGigV1SampleData.descriptionMinLength) characters."
            ))
        }
        errors += priceErrors(form)
        if form.scheduledAt <= (referenceNow ?? Date()) {
            errors.append(.init(field: .dateTime, message: "Date is in the past. Pick a future time."))
        }
        if form.location.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            errors.append(.init(field: .location, message: "Add a pickup or meetup location."))
        } else if form.place == nil {
            errors.append(.init(field: .location, message: "Pick an address from the suggestions."))
        }
        // RN's exact rule (`useGigForm.ts:290`).
        let duration = form.estimatedDuration.trimmingCharacters(in: .whitespacesAndNewlines)
        if !duration.isEmpty, (Double(duration) ?? 0) <= 0 {
            errors.append(.init(
                field: .estimatedDuration,
                message: "Estimated duration must be a positive number."
            ))
        }
        return errors
    }

    private func priceErrors(_ form: PostGigV1Form) -> [PostGigV1ValidationError] {
        let namesPrice = isEditMode ? form.priceType != .free : form.newStyle.hasPostersPrice
        var errors: [PostGigV1ValidationError] = []
        if namesPrice, form.pricing.amount == nil {
            // Only an older-bidding task can still drop its price.
            let missing = isEditMode && form.storedStyle?.hasPostersPrice != true
                ? "Enter a price, or pick Open to offers." : "Enter a price."
            let isEmpty = form.price.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            errors.append(.init(field: .price, message: isEmpty ? missing : "Price must be greater than zero."))
        }
        if !isEditMode, form.newStyle == .needNow, form.pricing.cardId == nil {
            errors.append(.init(field: .card, message: "Choose the card to hold the money on when someone accepts."))
        }
        return errors
    }

    // MARK: - Edit-mode prefill

    private func loadQuietVersion(_ gig: GigDTO, task: TaskInsightEdit) -> Bool {
        guard task.isCurrent, gig.id == task.id, gig.userId == task.poster,
              gig.status == "open", gig.acceptedBy == nil, gig.engagementMode != "instant_accept" else {
            state.loadState = .error("This task is no longer available to edit.")
            return false
        }
        guard let version = gig.updatedAt, !version.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            state.loadState = .error("Couldn’t check the latest version of this task. Please retry.")
            return false
        }
        quietEditVersion = version
        return true
    }

    private func requiresReload(_ failure: APIError) -> Bool {
        switch failure {
        case .clientError(status: 409, message: _), .forbidden, .notFound, .unauthorized: true
        default: false
        }
    }

    private func prefill(from gig: GigDTO) {
        var form = PostGigV1Form()
        form.category = GigsCategory(backendKey: gig.category) ?? .all
        form.storedCategory = gig.category.flatMap { $0.trimmingCharacters(in: .whitespaces).isEmpty ? nil : $0 }
        form.storedStyle = gig.priceStyle
        form.title = gig.title
        form.description = String((gig.description ?? "").prefix(PostGigV1SampleData.descriptionMaxLength))
        switch gig.payType {
        case "offers":
            form.priceType = .free
            form.price = ""
        case "hourly":
            form.priceType = .hourly
            form.price = Self.priceText(gig.price)
        default:
            form.priceType = .flat
            form.price = Self.priceText(gig.price)
        }
        if let scheduledStart = gig.scheduledStart, let date = Self.parseISO(scheduledStart) {
            form.scheduledAt = date
        }
        form.location = gig.exactAddress ?? gig.pickupAddress ?? ""
        // A task from the web may already have more photos than this composer can add.
        additionalPhotos = Array((gig.attachments ?? []).dropFirst(PostGigV1SampleData.maxPhotos))
        form.photos = (gig.attachments ?? [])
            .prefix(PostGigV1SampleData.maxPhotos)
            .map { PostGigV1Photo(id: $0, status: .uploaded(url: $0)) }
        // A13.8 P5 — the rest of RN's prefill (`useGigForm.ts:90-116`).
        form.cancellationPolicy = PostGigV1CancellationPolicy(rawValue: gig.cancellationPolicy ?? "") ?? .standard
        form.isUrgent = gig.isUrgent ?? false
        form.tags = (gig.tags ?? []).joined(separator: ", ")
        form.deadline = gig.deadline.flatMap(Self.parseISO)
        form.estimatedDuration = gig.estimatedDuration.map { hours in
            hours.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(hours)) : String(hours)
        } ?? ""
        form.items = (gig.items ?? [])
            .map {
                PostGigV1Item(
                    name: $0.name ?? "",
                    notes: $0.notes ?? "",
                    budgetCap: $0.budgetCap ?? "",
                    preferredStore: $0.preferredStore ?? ""
                )
            }
            .filter { !$0.isEmpty }
        // A task stored at (0, 0) has no real point: its editor asks for an address.
        if let latitude = gig.location?.latitude ?? gig.latitude,
           let longitude = gig.location?.longitude ?? gig.longitude,
           !(latitude == 0 && longitude == 0) {
            form.place = PostGigV1Place(address: form.location, latitude: latitude, longitude: longitude)
        }
        loadedWindow = nil
        if let start = DealTimes.date(gig.timeWindowStart), let end = DealTimes.date(gig.timeWindowEnd), end > start {
            loadedWindow = (start, end)
            form.scheduledAt = start
        }
        if let rows = gig.requirements {
            form.requirements = rows.map { GigRequirementChoice(key: $0.key, by: $0.isPosters ? .poster : .helper) }
            form.requirementsCategory = gig.category
        }
        loadedForm = form
        state.form = form
        state.validationErrors = []
    }

    private static func priceText(_ price: Double?) -> String {
        guard let price, price > 0 else { return "" }
        if price.truncatingRemainder(dividingBy: 1) == 0 {
            return String(Int(price))
        }
        return String(price)
    }

    private static func parseISO(_ string: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: string) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: string)
    }
}

extension PostGigV1Form {
    /// The category to send: a newly picked chip, otherwise the stored
    /// value as it was (so an edit never rewrites "Pet Care" to "petcare"
    /// or "Other" to a chip).
    var categoryForBody: String? {
        if category == .all { return storedCategory }
        if let storedCategory, GigsCategory(backendKey: storedCategory) == category { return storedCategory }
        return category.rawValue
    }
}
