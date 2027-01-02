//
//  GigComposeViewModel.swift
//  Pantopus
//
//  Drives the A12.8 describe-first Post-a-Task wizard (Describe → Fill
//  gaps → Price → Review → Success). State machine + chrome
//  derivation mirror `AddHomeWizardViewModel`; submission posts to
//  `POST /api/gigs/magic-post` via `GigsEndpoints.magicPost(...)` with
//  a 10-second undo window.
//

import Foundation
import Observation

// swiftlint:disable cyclomatic_complexity

// swiftlint:disable file_length

/// One-shot navigation events the host view consumes.
public enum GigComposeOutboundEvent: Sendable, Equatable {
    /// Pop the wizard with no further navigation.
    case dismiss
    /// Pop the wizard and navigate to the newly-created gig's detail.
    case openGigDetail(gigId: String)
    /// Open the editor of the task this form was posted as before.
    case editGig(gigId: String)
}

/// One Fill-gaps-step photo riding the real upload pipeline
/// (`POST /api/files/upload`). The raw bytes back the grid thumbnail;
/// `status` drives the per-tile spinner / retry / uploaded chrome.
struct GigComposeAttachment: Identifiable, Equatable {
    enum Status: Equatable {
        case uploading
        case failed
        case uploaded(url: String)
    }

    let id: String
    let imageData: Data
    var status: Status

    var uploadedURL: String? {
        if case let .uploaded(url) = status { return url }
        return nil
    }
}

/// One live row of the step-1 "Task details" module-prompts card. Values
/// derive from form state; tapping jumps to the matching editor.
struct GigModulePrompt: Identifiable, Hashable {
    enum Key: String {
        case when
        case location = "where"
        case effort
        case photos
        case budget
    }

    let key: Key
    let icon: PantopusIcon
    let label: String
    let value: String
    let isFilled: Bool

    var id: String {
        key.rawValue
    }
}

/// Which archetype module field group the Fill-gaps step renders.
enum GigModuleGroup: Equatable {
    case care
    case logistics
    case remote
    case event
    /// delivery_errand — pickup / drop-off route + the shopping list.
    case delivery
    /// pro_service_quote — licence / insurance / scope / deposit.
    case proService
}

@Observable
@MainActor
final class GigComposeViewModel: WizardModel, WizardDraftSaving {
    // MARK: - Public state

    /// Live form snapshot — mirrored into `@SceneStorage` so the wizard
    /// can be restored after process death.
    private(set) var form: GigComposeFormState

    /// True while the final `POST /api/gigs/magic-post` is in flight.
    private(set) var isSubmitting: Bool = false

    /// User-facing error message attached to the active step. Cleared on
    /// any successful step transition.
    private(set) var errorMessage: String?

    /// Transient info toast (e.g. "Task undone"). Cleared on the next
    /// step transition.
    private(set) var infoMessage: String?

    /// A quiet note that is neither success nor error (a checklist link
    /// that did not save). Cleared on the next step transition.
    private(set) var noteMessage: String?
    /// Set by a Home seasonal-checklist "Hire": the posted task is linked
    /// back to that checklist item once.
    var checklistLink: GigChecklistLink?

    /// Holds the new gig's id once `submit()` succeeds so the success
    /// step's primary CTA can route to the detail.
    private(set) var createdGigId: String?
    /// This form had been posted before, and its answer never came: nothing new was posted.
    private(set) var alreadyPosted: AlreadyPostedDTO?

    /// Counts returned by magic-post. They do not establish delivery.
    private(set) var notifiedCount: Int = 0
    private(set) var nearbyHelpers: Int = 0

    private(set) var isUndoing = false
    private(set) var undoSecondsRemaining = 0
    private var undoDeadline: Date?
    private var undoWindow: TimeInterval = 10

    var undoProgress: Double {
        min(1, Double(undoSecondsRemaining) / undoWindow)
    }

    /// One-shot navigation events the host view consumes.
    var pendingEvent: GigComposeOutboundEvent?

    /// E.1 — the composer picker sheet currently presented over the wizard,
    /// or nil. Transient UI state — deliberately not mirrored into
    /// `@SceneStorage` (a half-open sheet shouldn't survive process death).
    var activePickerSheet: GigPickerSheet?

    /// B.3 — true while the `POST /api/gigs/magic-draft` parse is in
    /// flight; the describe card shows a subtle "Parsing" indicator.
    private(set) var isParsingDraft = false

    /// B.3 — clarifying question returned by the parser, surfaced as a
    /// hint under the describe card. Cleared on fallback / failure.
    private(set) var clarifyingQuestion: String?

    /// B.3 — the latest backend draft for the current describe text.
    /// Committed into the form (empty fields only) when the user
    /// advances past the describe step.
    private(set) var magicDraft: MagicDraftDTO?

    /// Top-level confidence of the latest draft — echoed back as
    /// `ai_confidence` on magic-post.
    private(set) var draftConfidence: Double?

    /// Inspiration-template chips (`GET /api/gigs/templates/library`),
    /// cached per session. Empty on fetch failure (silent).
    private(set) var templates: [GigTaskTemplateDTO] = []

    /// P15.5 — Fill-gaps-step photos with their per-tile upload state.
    /// Transient (raw bytes can't ride `@SceneStorage`); uploaded URLs
    /// are mirrored into `form.photoIds` so they survive restore.
    private(set) var attachments: [GigComposeAttachment] = []
    /// The phone closed the app before all of them were up: said until one is added again.
    private(set) var photosGone: PhotosGone?

    /// "What must the job include?" is being read before its step opens.
    private(set) var isReadingIncludes = false

    /// Photos dropped from another app are still coming in: they aren't in `attachments` yet.
    var isLoadingDrop = false
    /// The same for photos chosen in the library: how many choices are still being read.
    var picksLoading = 0
    private var isLoadingPhotos: Bool {
        isLoadingDrop || picksLoading > 0
    }

    /// The price step's typical range and saved cards.
    let priceStep: GigPriceStepModel

    /// What a job of this kind can include, "Let Pantopus handle it" while its sheet is open, and what came of the
    /// instructions once the task was posted (`GigComposeViewModel+Deals`).
    let includes: GigRequirementList
    var instructing: LetPantopusModel?
    let instructionSaver: DealInstructionSaver
    /// When comparing would end, as the server said it for this draft.
    var instructionTime: InstructionTime?

    /// P6c — identity-picker rows: Personal plus one row per business
    /// seat from `GET /api/businesses/my-businesses`. Stays `[.personal]`
    /// until the fetch lands (or forever, on failure / no businesses).
    private(set) var identityOptions: [GigComposeIdentityOption] = [.personal]

    /// "A place" — address suggestions under Street (`GET /api/geo/autocomplete`).
    private(set) var placeSuggestions: [GeoSuggestion] = []
    /// The person's own home's point, for nearby address suggestions; a search never waits for it.
    private let placeSearchArea = HomeSearchArea()
    private(set) var isFindingPlace = false
    private(set) var placeSearchError: String?

    /// `yourAddress` — true while the primary Home loads, and why it can't be used.
    private(set) var isLoadingHome = false
    private(set) var homeAddressError: String?

    // MARK: - Private dependencies

    let api: APIClient
    private let uploader: MultipartUploader
    private let location: any LocationProviding
    private let draftQueue: any GigDraftQueueing
    private let isOnlineProvider: @MainActor () -> Bool

    /// B.3 — in-flight debounce for the Magic Task archetype parse.
    private var detectionTask: Task<Void, Never>?

    /// The in-flight "A place" lookup; a newer one supersedes it.
    private var placeTask: Task<Void, Never>?
    private var placeRevision = 0

    /// Success-step undo countdown ticker.
    private var undoCountdownTask: Task<Void, Never>?
    /// The person was told that this form's task may be there already: the next press sends it all the same.
    private var saidMaybeThere = false

    /// One-shot guard around the templates fetch.
    private var templatesLoaded = false

    /// P15.5 — in-flight photo uploads keyed by attachment id.
    private var uploadTasks: [String: Task<Void, Never>] = [:]

    /// P6c — id of the draft this wizard already stashed in the queue,
    /// so repeated offline submits replace rather than duplicate, and a
    /// later successful post removes it.
    private(set) var queuedDraftId: String?

    /// One-shot guard around the my-businesses identity fetch.
    private var identitiesLoaded = false

    // MARK: - Init

    init(
        api: APIClient = .shared,
        uploader: MultipartUploader = .shared,
        location: any LocationProviding = DeviceLocationProvider.shared,
        initialState: GigComposeFormState = .empty,
        // P6c — offline draft queue. Tests inject one over an ephemeral
        // UserDefaults suite.
        draftQueue: any GigDraftQueueing = GigDraftQueue.shared,
        // Defaults to the live NetworkMonitor in production. Tests inject
        // a closure returning a fixed value so the simulator's
        // NWPathMonitor doesn't gate `submit()` on CI runners.
        isOnlineProvider: @escaping @MainActor () -> Bool = { NetworkMonitor.shared.isOnline }
    ) {
        self.api = api
        self.uploader = uploader
        self.location = location
        self.draftQueue = draftQueue
        self.isOnlineProvider = isOnlineProvider
        priceStep = GigPriceStepModel(api: api)
        includes = GigRequirementList(api: api)
        instructionSaver = DealInstructionSaver(api: api)
        form = initialState
        seedAttachmentsFromPhotoIds()
    }

    /// Replace the in-memory form state from scene storage on first
    /// appear. No-op once the wizard has progressed past the restore.
    func restore(from snapshot: GigComposeFormState, draftId: String? = nil) {
        guard form == .empty else { return }
        form = snapshot
        // It went on with a saved draft before the system closed the app: posting it still takes that one along.
        queuedDraftId = draftId
        seedAttachmentsFromPhotoIds()
        if snapshot.photosWaiting != nil {
            form.photosWaiting = nil
            photosGone = PhotosGone(isAll: attachments.isEmpty)
        }
    }

    /// Rehydrate the attachment grid from restored `photoIds`. Only real
    /// uploaded URLs survive; legacy placeholder ids are dropped so they
    /// can't leak into the create body.
    private func seedAttachmentsFromPhotoIds() {
        form.photoIds = form.photoIds.filter { $0.hasPrefix("http") }
        attachments = form.photoIds.map {
            GigComposeAttachment(id: UUID().uuidString, imageData: Data(), status: .uploaded(url: $0))
        }
    }
}

extension GigComposeViewModel {
    // MARK: - WizardModel

    var chrome: WizardChrome {
        let step = currentStep
        return WizardChrome(
            title: step == .review && usesScope ? "Review task" : "Post a task",
            progressLabel: progressLabel(for: step),
            progressFraction: progressFraction(for: step),
            leading: leadingControl(for: step),
            primaryCTALabel: primaryCTALabel(for: step),
            primaryCTAEnabled: primaryEnabled(for: step) && !isSubmitting && !isReadingIncludes && !isUndoing,
            primaryCTAIdentifier: step == .describe ? "gigCompose.cta.reviewPost" : "wizardPrimaryCTA",
            secondaryCTA: secondaryCTA(for: step),
            secondaryCTAPlacement: usesScope && [.includes, .budget, .review].contains(step) ? .belowAsLink : .beside,
            isSubmitting: isSubmitting || isReadingIncludes || isUndoing,
            dirty: dirtyForCloseConfirm,
            showsProgressBar: step != .success
        )
    }

    func leadingTapped() {
        switch leadingControl(for: currentStep) {
        case .back: goBack()
        case .close: pendingEvent = .dismiss
        }
    }

    func discardConfirmed() {
        pendingEvent = .dismiss
    }

    func primaryTapped() {
        Task { await advance() }
    }

    #if DEBUG
    func advanceForTesting() async {
        await advance()
    }
    #endif

    func secondaryTapped() {
        switch currentStep {
        case .success:
            // Success step's "Done" — return to the feed.
            pendingEvent = .dismiss
        case .describe where form.composeMode == .magic:
            // "Pick category" ghost — drop into the manual archetype picker.
            setComposeMode(.manual)
        case .includes:
            skipIncludes()
            goOn(from: .includes)
        case .budget where usesScope, .review where usesScope:
            // The way shown as chosen is kept with it, so the draft can be posted as it stands.
            if form.pricing.style == nil { form.pricing.style = priceStyle }
            saveDraftConfirmed()
        default:
            break
        }
    }

    // MARK: - B.3 Magic Task

    /// Switch the step-1 entry mode (Magic describe ⇄ manual picker).
    func setComposeMode(_ mode: ComposeMode) {
        form.composeMode = mode
    }

    /// Debounce before the describe text is parsed (real NLP roundtrip,
    /// so longer than a local keyword match would need).
    static let describeDebounceNanos: UInt64 = 700_000_000

    /// Minimum word count before the backend parser is worth a roundtrip.
    static let magicDraftMinWords = 3

    /// Update the plain-English describe text and (re)schedule a debounced
    /// parse. Cancelling the previous task also cancels any in-flight
    /// magic-draft request (URLSession honours task cancellation).
    func setDescribeText(_ text: String) {
        form.describeText = String(text.prefix(GigComposeLimits.describeMax))
        detectionTask?.cancel()
        let snapshot = form.describeText
        detectionTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: Self.describeDebounceNanos)
            guard let self, !Task.isCancelled else { return }
            await parseDescribe(snapshot)
        }
    }

    /// Debounced describe-text parse. ≥ `magicDraftMinWords` words →
    /// `POST /api/gigs/magic-draft`; shorter input — or a failed /
    /// errored request — falls back to the deterministic keyword
    /// matcher so detection always works offline.
    func parseDescribe(_ snapshot: String) async {
        guard form.describeText == snapshot else { return }
        let words = snapshot.split(whereSeparator: \.isWhitespace)
        guard words.count >= Self.magicDraftMinWords else {
            magicDraft = nil
            draftConfidence = nil
            clarifyingQuestion = nil
            applyDetection(for: snapshot)
            return
        }
        isParsingDraft = true
        defer { isParsingDraft = false }
        do {
            let coordinate = location.cachedCoordinate()
            let body = MagicDraftRequestBody(
                text: snapshot,
                context: coordinate.map {
                    MagicDraftContext(latitude: $0.latitude, longitude: $0.longitude)
                },
                // Uploaded photo/attachment URLs ride along so the
                // parser can fold them into the draft.
                attachmentUrls: form.photoIds.isEmpty ? nil : form.photoIds
            )
            let response: MagicDraftResponse = try await api.request(GigsEndpoints.magicDraft(body: body))
            // The text may have changed while the request was in flight —
            // a newer debounce owns the field now.
            guard form.describeText == snapshot else { return }
            apply(draft: response, for: snapshot)
        } catch {
            guard form.describeText == snapshot, !Task.isCancelled else { return }
            magicDraft = nil
            draftConfidence = nil
            clarifyingQuestion = nil
            applyDetection(for: snapshot)
        }
    }

    /// Commit a magic-draft response: stash the draft for the
    /// advance-time prefill, surface the clarifying question, and mirror
    /// the parsed category into the detected-category row. Falls back
    /// to the keyword matcher when the backend returned no category.
    func apply(draft response: MagicDraftResponse, for text: String) {
        magicDraft = response.draft
        draftConfidence = response.confidence
        clarifyingQuestion = (response.clarifyingQuestion?.isEmpty == false)
            ? response.clarifyingQuestion
            : nil
        let detected = GigComposeCategory.from(backendCategory: response.draft.category)
            ?? Self.detectArchetype(from: text)
        form.detectedArchetype = detected
        if let detected { form.category = detected }
        if let archetype = response.draft.taskArchetype, !archetype.isEmpty {
            form.taskArchetype = archetype
        }
    }

    /// Apply the keyword-matched archetype if the text hasn't changed
    /// since the debounce fired. Mirrors the detected category into
    /// `form.category` so the rest of the wizard + submission consume it.
    func applyDetection(for text: String) {
        guard form.describeText == text else { return }
        let detected = Self.detectArchetype(from: text)
        form.detectedArchetype = detected
        if let detected { form.category = detected }
    }

    /// Keyword → archetype map shared by the deterministic detector and
    /// the describe-card entity highlighter. Order matters — first hit
    /// wins.
    static let archetypeKeywords: [(category: GigComposeCategory, keywords: [String])] = [
        (.moving, ["move", "moving", "haul", "u-haul", "load boxes"]),
        (.cleaning, ["clean", "tidy", "scrub", "vacuum", "mop"]),
        (.gardening, ["mow", "lawn", "garden", "weed", "hedge", "landscap", "yard"]),
        (
            .handyman,
            [
                "assemble", "ikea", "furniture", "shelf", "shelves", "mount", "drill",
                "fix", "repair", "install", "handy", "patch", "drywall"
            ]
        ),
        (.petcare, ["dog", "cat", " pet", "puppy", "litter", "groom", "walk"]),
        (.childcare, ["babysit", "nanny", "kids", "child", "daycare"]),
        (.tutoring, ["tutor", "lesson", "math", "homework", "test prep", "teach"]),
        (.photography, ["photo", "portrait", "headshot"]),
        (.cooking, ["cook", "chef", "meal", "cater"]),
        (.delivery, ["deliver", "pickup", "pick up", "drop off", "errand", "courier"]),
        (.tech, ["wifi", "wi-fi", "computer", "laptop", "printer", "router", "troubleshoot", "setup"]),
        (.eventHelp, ["event", "party", "birthday", "decorat"])
    ]

    /// Deterministic keyword → archetype map. Synchronous fallback for
    /// short input and for magic-draft request failures.
    static func detectArchetype(from text: String) -> GigComposeCategory? {
        let lower = text.lowercased()
        guard lower.count >= 3 else { return nil }
        for entry in archetypeKeywords where entry.keywords.contains(where: { lower.contains($0) }) {
            return entry.category
        }
        return nil
    }

    // MARK: - Templates library

    /// Fetch the inspiration-template chips once per session
    /// (`GET /api/gigs/templates/library`). Failure is silent — the row
    /// simply doesn't render.
    func loadTemplatesIfNeeded() async {
        guard !templatesLoaded else { return }
        templatesLoaded = true
        do {
            let response: GigTemplateLibraryResponse = try await api.request(GigsEndpoints.templatesLibrary())
            templates = response.templates
        } catch {
            templates = []
        }
    }

    /// Seed the describe field from a tapped template chip and kick the
    /// debounced parse.
    func applyTemplate(_ template: GigTaskTemplateDTO) {
        guard let title = template.template?.title, !title.isEmpty else { return }
        setDescribeText(title)
    }

    // MARK: - P6c Identity (persona switching)

    /// Fetch the user's business seats once per wizard
    /// (`GET /api/businesses/my-businesses`, route
    /// `backend/routes/businesses.js:682`). Failure is silent — the chip
    /// stays a static "Personal · You". A business is postable only via
    /// its own user id (`business_user_id` on the membership row); rows
    /// without one — or without a display name — are hidden.
    func loadIdentitiesIfNeeded() async {
        guard !identitiesLoaded else { return }
        identitiesLoaded = true
        do {
            let response: MyBusinessesResponse = try await api.request(BusinessesEndpoints.myBusinesses())
            var seen = Set<String>()
            let businesses: [GigComposeIdentityOption] = response.businesses.compactMap { membership in
                let businessUserId = membership.businessUserId
                guard !businessUserId.isEmpty, seen.insert(businessUserId).inserted else { return nil }
                guard let name = displayName(for: membership) else { return nil }
                return GigComposeIdentityOption(
                    id: businessUserId,
                    beneficiaryUserId: businessUserId,
                    label: name
                )
            }
            identityOptions = [.personal] + businesses
            // A restored form may carry a beneficiary the user no longer
            // has a seat on — fall back to Personal so the post can't
            // ride a stale id.
            if let current = form.beneficiaryUserId,
               !businesses.contains(where: { $0.beneficiaryUserId == current }) {
                selectIdentity(.personal)
            }
        } catch {
            // Silent — persona switching simply isn't offered.
        }
    }

    /// Chip-menu selection. Personal clears the beneficiary; a business
    /// stamps its user id + display name into the (persisted) form.
    func selectIdentity(_ option: GigComposeIdentityOption) {
        form.beneficiaryUserId = option.beneficiaryUserId
        form.beneficiaryName = option.beneficiaryUserId == nil ? nil : option.label
    }

    private func displayName(for membership: BusinessMembership) -> String? {
        let name = membership.business.name ?? membership.business.username
        guard let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return name
    }

    // MARK: - Field updates

    func selectCategory(_ category: GigComposeCategory) {
        form.category = category
    }

    /// A12.8 — step-1 engagement tile. Mirrors into `scheduleType`
    /// (Recurring → recurring, Open-ended → flexible); One-time clears a
    /// recurring/flexible leftover so the When picker re-prompts.
    func selectEngagementMode(_ mode: GigComposeEngagementMode) {
        form.engagementTile = mode
        switch mode {
        case .oneTime:
            if form.scheduleType == .recurring || form.scheduleType == .flexible {
                form.scheduleType = nil
            }
        case .recurring:
            form.scheduleType = .recurring
        case .openEnded:
            form.scheduleType = .flexible
        }
    }

    /// The price step: how long, who names the price, the price and the card.
    func setPricing(_ choice: GigPriceChoice) {
        form.pricing = choice
        form.pricing.price = sanitizeBudget(choice.price)
    }

    func setTitle(_ title: String) {
        // Hard-stop typing past the max so the user can't enter
        // server-rejecting values. The validation guard on advance still
        // catches the case where state restored from older builds.
        form.title = String(title.prefix(GigComposeLimits.titleMax))
    }

    func setDescription(_ description: String) {
        form.description = String(description.prefix(GigComposeLimits.descriptionMax))
    }

    /// Generic form mutator for the Fill-gaps module field groups —
    /// avoids one bespoke setter per module field.
    func updateForm(_ mutate: (inout GigComposeFormState) -> Void) {
        mutate(&form)
    }

    // MARK: - P15.5 Photo uploads

    /// True while any photo upload is still in flight — gates the
    /// Continue / Post CTAs so a half-uploaded gig can't ship.
    var hasUploadsInFlight: Bool {
        isLoadingPhotos || attachments.contains { $0.status == .uploading }
    }

    /// Add a picked photo and immediately upload it in the background.
    /// Caps the grid at `GigComposeLimits.maxPhotos` — extra calls are
    /// ignored. The first photo is the gig's cover.
    func addPhotoData(_ data: Data) {
        guard attachments.count < GigComposeLimits.maxPhotos, !data.isEmpty else { return }
        let attachment = GigComposeAttachment(id: UUID().uuidString, imageData: data, status: .uploading)
        attachments.append(attachment)
        photosGone = nil
        syncPhotoIds()
        startUpload(attachmentId: attachment.id)
    }

    /// Tap-to-retry on a failed tile.
    func retryUpload(id: String) {
        guard let index = attachments.firstIndex(where: { $0.id == id }),
              attachments[index].status == .failed else { return }
        attachments[index].status = .uploading
        startUpload(attachmentId: id)
    }

    /// Remove a photo (any state). Cancels an in-flight upload and drops
    /// the mirrored URL from `form.photoIds`.
    func removeAttachment(id: String) {
        uploadTasks[id]?.cancel()
        uploadTasks[id] = nil
        guard let index = attachments.firstIndex(where: { $0.id == id }) else { return }
        attachments.remove(at: index)
        syncPhotoIds()
    }

    private func startUpload(attachmentId: String) {
        uploadTasks[attachmentId] = Task { [weak self] in
            await self?.performUpload(attachmentId: attachmentId)
        }
    }

    /// Push one photo through `POST /api/files/upload` (same mechanism
    /// as the Delivery Proof sheet) and mirror the resulting URL into
    /// `form.photoIds` so it rides the post body's `attachments`.
    func performUpload(attachmentId: String) async {
        guard let attachment = attachments.first(where: { $0.id == attachmentId }) else { return }
        do {
            let response = try await uploader.uploadFile(
                .photo(attachment.imageData, name: "gig-\(attachmentId.prefix(6))"),
                formFields: ["file_type": "gig_photo"]
            )
            guard let index = attachments.firstIndex(where: { $0.id == attachmentId }) else { return }
            attachments[index].status = .uploaded(url: response.file.url)
            syncPhotoIds()
        } catch {
            guard let index = attachments.firstIndex(where: { $0.id == attachmentId }) else { return }
            attachments[index].status = .failed
        }
    }

    /// Rebuild `form.photoIds` in *grid* order (not upload-completion
    /// order) so the first tile stays the cover even when concurrent
    /// uploads finish out of order.
    private func syncPhotoIds() {
        form.photoIds = attachments.compactMap(\.uploadedURL)
        let waiting = attachments.count - form.photoIds.count
        form.photosWaiting = waiting > 0 ? waiting : nil
    }

    #if DEBUG
    /// Test hook — wait for every kicked upload task to settle.
    func awaitUploadsForTesting() async {
        for task in uploadTasks.values {
            await task.value
        }
    }
    #endif

    func selectScheduleType(_ type: GigComposeScheduleType) {
        form.scheduleType = type
        // Clear the date when leaving "one-time" so it can't bleed past.
        if type != .oneTime {
            form.scheduledStartISO = nil
            form.windowEndISO = nil
        }
    }

    func setScheduledStart(_ date: Date?) {
        // Another start keeps how long after it the task can still be done.
        let room = windowEnd.flatMap { end in starts.map { end.timeIntervalSince($0) } }
        if let date {
            form.scheduledStartISO = ISO8601DateFormatter().string(from: date)
        } else {
            form.scheduledStartISO = nil
        }
        form.windowEndISO = date.flatMap { date in room.map { DealTimes.iso(date.addingTimeInterval($0)) } }
    }

    func selectLocationMode(_ mode: GigComposeLocationMode) {
        form.locationMode = mode
        if mode == .yourAddress, form.homeAddress == nil { loadHomeAddress() }
    }

    /// A new Street needs a new pick: search as Add Home does (3+
    /// characters after a 300 ms pause; every lookup is billed). City,
    /// State and ZIP stay editable and keep the picked point.
    func updatePlaceAddress(line1: String? = nil, city: String? = nil, state: String? = nil, zip: String? = nil) {
        if let line1, line1 != form.placeAddress.line1 {
            form.placeAddress.line1 = line1
            form.placeAddress.latitude = nil
            form.placeAddress.longitude = nil
            searchPlaces(for: line1)
        }
        if let city { form.placeAddress.city = city }
        if let state { form.placeAddress.state = state }
        if let zip { form.placeAddress.zip = zip }
    }

    // MARK: - E.1 Composer picker sheets

    /// Present one of the composer's bottom-sheet pickers.
    func presentPicker(_ sheet: GigPickerSheet) {
        activePickerSheet = sheet
    }

    /// Dismiss whichever picker sheet is open.
    func dismissPicker() {
        activePickerSheet = nil
    }

    /// Step-1 module-prompt row tap → the matching editor.
    func handleModulePromptTap(_ key: GigModulePrompt.Key) {
        switch key {
        case .when: presentPicker(.when)
        case .location: presentPicker(.location)
        case .effort: presentPicker(.effort)
        case .budget: transition(to: .budget)
        case .photos: break // The view owns the PhotosPicker presentation.
        }
    }

    /// E.1 — set (or clear) the optional deadline. `iso == nil` ⇒ flexible.
    func setDeadline(_ iso: String?) {
        form.deadlineISO = iso
    }

    /// E.1 — choose the cancellation-policy tier.
    func setCancellationPolicy(_ policy: GigCancellationPolicy) {
        form.cancellationPolicy = policy
    }

    /// E.1 — toggle the urgent boost flag.
    func setUrgent(_ isUrgent: Bool) {
        form.isUrgent = isUrgent
    }

    /// E.1 — add a tag if there's room (`maxTags`). No-op on duplicates or
    /// empty input.
    func addTag(_ raw: String) {
        guard let tag = Self.normalizeTag(raw),
              form.tags.count < GigComposeLimits.maxTags,
              !form.tags.contains(tag)
        else { return }
        form.tags.append(tag)
    }

    /// E.1 — remove a tag by its normalised value.
    func removeTag(_ tag: String) {
        form.tags.removeAll { $0 == tag }
    }

    /// E.1 — add a suggested tag if absent, remove it if already chosen.
    func toggleTag(_ raw: String) {
        guard let tag = Self.normalizeTag(raw) else { return }
        if form.tags.contains(tag) {
            removeTag(tag)
        } else {
            addTag(tag)
        }
    }

    /// Normalise a freeform tag into the stored form: trimmed, lowercased,
    /// without a leading `#`, whitespace collapsed to single hyphens, capped
    /// at 50 chars. Returns nil for empty input.
    static func normalizeTag(_ raw: String) -> String? {
        let lowered = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let withoutHash = lowered.hasPrefix("#") ? String(lowered.dropFirst()) : lowered
        let hyphenated = withoutHash
            .split { $0 == " " || $0 == "\t" }
            .joined(separator: "-")
        let capped = String(hyphenated.prefix(50))
        return capped.isEmpty ? nil : capped
    }

    // MARK: - State transitions

    var currentStep: GigComposeStep {
        let step = GigComposeStep(rawValue: form.step) ?? .describe
        // A draft kept on a step this person no longer has.
        return step == .includes && !usesScope ? .budget : step
    }

    /// True when the active step's inputs are valid enough to advance.
    /// Exposed for tests and for the chrome's `primaryCTAEnabled` flag.
    var canAdvance: Bool {
        primaryEnabled(for: currentStep)
    }

    private func advance() async {
        guard !isSubmitting, !isUndoing, !isReadingIncludes else { return }
        switch currentStep {
        case .describe:
            // Leaving the describe step on the Magic path commits the
            // parsed draft into any fields the user hasn't filled
            // themselves. The manual path lands on Fill gaps unprefilled.
            if form.composeMode == .magic { prefillFromMagicDraft() }
            transition(to: .fillGaps)
        case .fillGaps:
            if usesScope {
                isReadingIncludes = true
                await readIncludes()
                isReadingIncludes = false
            }
            goOn(from: .fillGaps)
        case .includes:
            goOn(from: .includes)
        case .budget:
            // The way shown as chosen is the way it is posted, also when nobody tapped it.
            form.pricing.style = priceStyle
            transition(to: .review)
        case .review:
            await submit()
        case .success:
            if let gigId = createdGigId {
                pendingEvent = alreadyPosted?.canEdit == true ? .editGig(gigId: gigId) : .openGigDetail(gigId: gigId)
            }
        }
    }

    /// B.3 — fold the stashed magic draft into the form. Prefill is
    /// deliberately empty-fields-only so a user who already typed a
    /// title (or picked a budget) never gets stomped by the parser.
    private func prefillFromMagicDraft() {
        guard let draft = magicDraft else { return }
        if form.title.isEmpty, let title = draft.title, !title.isEmpty {
            form.title = String(title.prefix(GigComposeLimits.titleMax))
        }
        if form.description.isEmpty, let description = draft.description, !description.isEmpty {
            form.description = String(description.prefix(GigComposeLimits.descriptionMax))
        }
        // The price they described; a range never becomes one.
        if form.pricing.style == nil, form.pricing.price.isEmpty,
           draft.payType == "fixed", let fixed = draft.budgetFixed, fixed > 0 {
            form.pricing.price = Self.formatBudgetValue(fixed)
        }
        if form.scheduleType == nil {
            // Only the clean maps: backend "scheduled" → one-time,
            // "flexible" → flexible. "asap"/"today" have no wizard
            // equivalent, so the user picks on the Fill-gaps step.
            switch draft.scheduleType {
            case "scheduled": form.scheduleType = .oneTime
            case "flexible": form.scheduleType = .flexible
            default: break
            }
        }
        if form.tags.isEmpty, let tags = draft.tags {
            for tag in tags.prefix(GigComposeLimits.maxTags) {
                addTag(tag)
            }
        }
        if form.pricing.length == nil, let hours = draft.estimatedHours {
            form.pricing.length = GigTaskLength.nearest(to: hours)
        }
        if form.taskArchetype == nil, let archetype = draft.taskArchetype, !archetype.isEmpty {
            form.taskArchetype = archetype
        }
        if draft.isUrgent == true { form.isUrgent = true }
        // Module objects ride straight through when the parser carried
        // them (empty-only so user edits never get stomped).
        if form.careDetails == nil { form.careDetails = draft.careDetails }
        if form.logisticsDetails == nil { form.logisticsDetails = draft.logisticsDetails }
        if form.remoteDetails == nil { form.remoteDetails = draft.remoteDetails }
        if form.urgentDetails == nil { form.urgentDetails = draft.urgentDetails }
        if form.eventDetails == nil { form.eventDetails = draft.eventDetails }
        if form.items.isEmpty, let items = draft.items { form.items = Array(items.prefix(20)) }
        prefillFlatModules(from: draft)
    }

    /// Fold the parser's flat delivery / pro-service suggestions into
    /// the two module editors (RN `gig-v2/new.tsx:231-251`). Empty-only
    /// so a user's own typing is never stomped.
    private func prefillFlatModules(from draft: MagicDraftDTO) {
        let hasDelivery = draft.pickupAddress != nil || draft.dropoffAddress != nil
            || draft.pickupNotes != nil || draft.dropoffNotes != nil
            || draft.deliveryProofRequired != nil
        if form.deliveryDetails == nil, hasDelivery {
            form.deliveryDetails = GigDeliveryDetails(
                pickupAddress: draft.pickupAddress,
                pickupNotes: draft.pickupNotes,
                dropoffAddress: draft.dropoffAddress,
                dropoffNotes: draft.dropoffNotes,
                proofRequired: draft.deliveryProofRequired
            )
        }
        let hasPro = draft.requiresLicense != nil || draft.scopeDescription != nil
            || draft.licenseType != nil || draft.requiresInsurance != nil
            || draft.depositRequired != nil || draft.depositAmount != nil
        if form.proServiceDetails == nil, hasPro {
            var depositText: String?
            if let amount = draft.depositAmount { depositText = Self.formatBudgetValue(amount) }
            form.proServiceDetails = GigProServiceDetails(
                requiresLicense: draft.requiresLicense,
                licenseType: draft.licenseType,
                requiresInsurance: draft.requiresInsurance,
                scopeDescription: draft.scopeDescription,
                depositRequired: draft.depositRequired,
                depositAmount: depositText
            )
        }
    }

    /// Render a draft dollar amount into the budget text fields —
    /// whole numbers without the trailing ".0".
    private static func formatBudgetValue(_ value: Double) -> String {
        value.truncatingRemainder(dividingBy: 1) == 0
            ? String(Int(value))
            : String(format: "%.2f", value)
    }

    private func goBack() {
        guard let index = steps.firstIndex(of: currentStep), index > 0 else { return }
        transition(to: steps[index - 1])
    }

    /// The step after this one, as this task's steps are.
    private func goOn(from step: GigComposeStep) {
        guard let index = steps.firstIndex(of: step) else { return transition(to: .budget) }
        transition(to: steps[min(index + 1, steps.count - 1)])
    }

    /// Back to a step whose row was tapped on Review task.
    func goTo(_ step: GigComposeStep) {
        transition(to: step)
    }

    private func transition(to step: GigComposeStep) {
        form.step = step.rawValue
        errorMessage = nil
        infoMessage = nil
        noteMessage = nil
        if let stepNumber = number(of: step) {
            Analytics.track(
                .screenComposeGigWizardStepViewed(
                    stepNumber: stepNumber,
                    stepName: String(describing: step)
                )
            )
        }
    }
}

extension GigComposeViewModel {
    // MARK: - A12.8 Live module prompts ("Task details" card)

    /// The five live When / Where / Effort / Photos / Budget rows. Values
    /// derive from form state; filled-ness drives the green-check vs
    /// amber-Add chrome.
    var modulePrompts: [GigModulePrompt] {
        [
            GigModulePrompt(
                key: .when,
                icon: .calendar,
                label: "When",
                value: whenSummary ?? "When does it happen?",
                isFilled: whenSummary != nil
            ),
            GigModulePrompt(
                key: .location,
                icon: .mapPin,
                label: "Where",
                value: whereSummary ?? "Where does it happen?",
                isFilled: whereSummary != nil
            ),
            GigModulePrompt(
                key: .effort,
                icon: .timer,
                label: "Effort",
                value: effortSummary ?? "Rough time estimate",
                isFilled: effortSummary != nil
            ),
            GigModulePrompt(
                key: .photos,
                icon: .camera,
                label: "Photos",
                value: photosSummaryValue ?? "Recommended for better offers",
                isFilled: photosSummaryValue != nil
            ),
            GigModulePrompt(
                key: .budget,
                icon: .wallet,
                label: "Price",
                value: priceSummary ?? "Set a price",
                isFilled: priceSummary != nil
            )
        ]
    }

    /// Summary of the schedule sent with the task. Returns nil when the
    /// schedule is still unset (or one-time without a date).
    var whenSummary: String? {
        switch form.scheduleType {
        case .oneTime:
            guard let iso = form.scheduledStartISO,
                  let date = ISO8601DateFormatter().date(from: iso) else { return nil }
            let fmt = DateFormatter()
            fmt.dateFormat = "EEE MMM d · h:mm a"
            return fmt.string(from: date)
        case .recurring:
            return "Flexible · No repeats scheduled"
        case .flexible:
            return "Flexible"
        case nil:
            return nil
        }
    }

    /// Resolved location line — nil when unset or an incomplete address.
    var whereSummary: String? {
        switch form.locationMode {
        case .yourAddress:
            guard let home = form.homeAddress else { return "Your saved address" }
            return [home.line1, home.city].filter { !$0.isEmpty }.joined(separator: ", ")
        case .virtual:
            return "Remote / Online"
        case .aPlace:
            guard form.placeAddress.isComplete else { return nil }
            return form.placeAddress.line1.trimmingCharacters(in: .whitespacesAndNewlines)
        case nil:
            return nil
        }
    }

    /// "2 hours" — nil when nobody said how long.
    var effortSummary: String? {
        form.pricing.length?.label
    }

    private var photosSummaryValue: String? {
        let count = form.photoIds.count
        guard count > 0 else { return nil }
        return count == 1 ? "1 photo added" : "\(count) photos added"
    }

    /// "$40", "$40 · Need now" or "Get quotes" — nil until there is a price or quotes were chosen.
    var priceSummary: String? {
        guard priceStyle.hasPostersPrice else { return form.pricing.style == nil ? nil : priceStyle.label }
        guard let amount = form.pricing.amount else { return nil }
        let price = GigOwnerBidsPanel.amountLabel(amount)
        return priceStyle == .needNow ? "\(price) · \(priceStyle.label)" : price
    }

    /// Which archetype module field group the Fill-gaps step renders.
    /// Derived from the parsed `task_archetype`, falling back to a
    /// category-based default on the manual path. Logic lives on
    /// `GigMagicPostBuilder` (P6c) so the draft-queue retry gates the
    /// module objects identically.
    var activeModuleGroup: GigModuleGroup? {
        GigMagicPostBuilder.moduleGroup(for: form)
    }

    // MARK: - Price step

    /// Who names the price: the poster's choice, else the first one for this kind of work.
    var priceStyle: GigPriceStyle {
        GigMagicPostBuilder.priceStyle(for: form)
    }

    var priceStyles: [GigPriceStyle] {
        GigMagicPostBuilder.priceStyles(for: form)
    }

    /// What the typical range is asked for: the kind of work, near the task's address when it has one.
    var priceJob: GigPriceFields.Job {
        let address: GigComposePlaceAddress? = switch form.locationMode {
        case .yourAddress: form.homeAddress
        case .aPlace: form.placeAddress
        case .virtual, nil: nil
        }
        return GigPriceFields.Job(category: form.category?.rawValue, latitude: address?.latitude, longitude: address?.longitude)
    }
}

extension GigComposeViewModel {
    // MARK: - API

    private func submit() async {
        guard createdGigId == nil, !isSubmitting else { return }
        infoMessage = nil
        errorMessage = nil
        Analytics.track(.ctaComposeGigSubmit)
        if !isOnlineProvider() {
            stashOfflineDraft()
            errorMessage = "You're offline. Reconnect to post your task."
            return
        }
        keepRequestId()
        guard let body = buildMagicPostBody() else {
            errorMessage = "Please complete each step before posting."
            return
        }
        isSubmitting = true
        defer { isSubmitting = false }
        if await holdsBack() { return }
        // Kept before it goes out: the app may be closed before the answer is here.
        let before = form.reply
        form.reply = before ?? .waiting
        let requestedAt = Date()
        do {
            let response: MagicPostResponse = try await GigAdultAsk.send(GigsEndpoints.magicPost(body: body), api: api)
            notifiedCount = response.notifiedCount ?? 0
            nearbyHelpers = response.nearbyHelpers ?? 0
            isThere(response.gig, before: response.alreadyPosted)
            startUndoCountdown(for: response.gig, requestedAt: requestedAt)
            await followPost(of: response.gig)
        } catch let refusal as APIError where refusal.isPlainNo {
            form.reply = before
            errorMessage = refusal.errorDescription
        } catch {
            await gotNoAnswer(error)
        }
    }

    /// True when it mustn't simply be sent: it got no answer before, and its task is there, or might be and wasn't said yet.
    private func holdsBack() async -> Bool {
        guard let reply = form.reply, reply != .notThere else { return false }
        if reply == .waiting {
            let (found, known) = await GigPostedCheck.ask(about: form, api: api)
            form.reply = known
            switch found {
            case let .posted(gig, before):
                isThere(gig, before: before)
                await followPost(of: gig)
                return true
            case .safeToSend: return false
            case .unknown: break
            }
        }
        guard !saidMaybeThere else { return false }
        saidMaybeThere = true
        errorMessage = "This task may already be posted. Check My Tasks before posting again."
        return true
    }

    private func gotNoAnswer(_ error: any Error) async {
        if Self.isConnectivityError(error) { stashOfflineDraft() }
        let (found, known) = await GigPostedCheck.ask(about: form, api: api)
        form.reply = known
        if let queuedDraftId { draftQueue.update(form, id: queuedDraftId) }
        switch found {
        case let .posted(gig, before):
            isThere(gig, before: before)
            await followPost(of: gig)
        case .safeToSend:
            errorMessage = "We couldn't confirm your post."
        case .unknown:
            saidMaybeThere = true
            errorMessage = "We couldn't confirm your post. Check My Tasks before posting again."
        }
    }

    private func isThere(_ gig: MagicPostGigDTO, before: AlreadyPostedDTO?) {
        isSubmitting = false
        forgetQueuedDraft()
        form.reply = nil
        saidMaybeThere = false
        createdGigId = gig.id
        alreadyPosted = before
        transition(to: .success)
    }

    /// What comes after a post. For a task that was up already: only what is still missing, and only while it is open.
    private func followPost(of gig: MagicPostGigDTO) async {
        if alreadyPosted != nil, gig.status != "open" { return }
        // The task is up; only now do the poster's instructions start, and its success doesn't wait for them.
        Task { await startInstructions() }
        // The server leaves an item that is linked to this task as it is.
        if let checklistLink { await linkChecklistItem(checklistLink, gigId: gig.id) }
    }

    /// The form's own id, before it is sent or put aside: the one its draft already has, else a new one.
    private func keepRequestId() {
        guard form.requestId == nil else { return }
        form.requestId = draftQueue.drafts.first { $0.id == queuedDraftId }?.form.requestId ?? UUID().uuidString
    }

    /// Posted, or posted before: the copies of this form that waited here are done.
    private func forgetQueuedDraft() {
        for draft in draftQueue.drafts where draft.id == queuedDraftId || draft.form.requestId == form.requestId {
            draftQueue.remove(id: draft.id)
        }
        queuedDraftId = nil
    }

    /// A checklist "Hire": link the posted task to its item once. The task
    /// stands either way; a failed link only leaves a quiet note.
    private func linkChecklistItem(_ link: GigChecklistLink, gigId: String) async {
        do {
            let _: SeasonalChecklistItemDTO = try await api.request(
                HomeDashboardEndpoints.hireSeasonalChecklistItem(homeId: link.homeId, itemId: link.itemId, gigId: gigId)
            )
        } catch {
            guard createdGigId == gigId else { return }
            noteMessage = "This task could not be marked on your seasonal checklist."
        }
    }

    // MARK: - P6c Offline draft queue

    /// Persist the live form into the pending-drafts queue, replacing
    /// this wizard's earlier stash so repeat failures never duplicate.
    private func stashOfflineDraft() {
        keepRequestId()
        queuedDraftId = draftQueue.enqueue(form, replacing: queuedDraftId)
    }

    /// The newest draft this person saved, while the form is still empty: the first step offers to go on with it.
    var savedDraft: GigPendingDraft? {
        form.hasAnyData ? nil : draftQueue.drafts.last
    }

    /// Goes on with a saved draft, every choice as it was. Saving it again replaces it.
    func open(_ draft: GigPendingDraft) {
        // Only how to begin was chosen so far, or the card wouldn't be there.
        form = .empty
        restore(from: draft.form)
        photosGone?.isDraft = true
        queuedDraftId = draft.id
        if form.requirementsCategory != nil { Task { await readIncludes(ticks: false) } }
    }

    /// "Save draft" on the close confirm — stash + dismiss. The feed's
    /// draft banner picks it up from there.
    func saveDraftConfirmed() {
        stashOfflineDraft()
        pendingEvent = .dismiss
    }

    /// Connectivity taxonomy for the enqueue-on-failure path: the
    /// client's `.transport` wrapper or a bare network-class `URLError`.
    static func isConnectivityError(_ error: any Error) -> Bool {
        if let apiError = error as? APIError {
            if case let .transport(underlying) = apiError {
                return connectivityURLErrorCodes.contains(underlying.code)
            }
            return false
        }
        if let urlError = error as? URLError {
            return connectivityURLErrorCodes.contains(urlError.code)
        }
        return false
    }

    private static let connectivityURLErrorCodes: Set<URLError.Code> = [
        .notConnectedToInternet, .networkConnectionLost, .timedOut,
        .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed,
        .dataNotAllowed, .internationalRoamingOff
    ]

    /// The server starts the window before it sends the receipt. A legacy receipt
    /// with just a duration can only count from when we sent the request.
    private func startUndoCountdown(for gig: MagicPostGigDTO, requestedAt: Date) {
        undoCountdownTask?.cancel()
        undoDeadline = nil
        undoSecondsRemaining = 0
        guard gig.canUndo == true else { return }
        let window = min(gig.undoWindowMs ?? 10000, 10000)
        guard window > 0 else { return }
        undoWindow = Double(window) / 1000
        let deadline: Date
        if let expiresAt = gig.undoExpiresAt {
            guard let expiry = DealTimes.date(expiresAt) else { return }
            deadline = min(expiry, Date().addingTimeInterval(undoWindow))
        } else {
            guard gig.undoWindowMs != nil else { return }
            deadline = requestedAt.addingTimeInterval(undoWindow)
        }
        guard deadline > Date() else { return }
        undoDeadline = deadline
        undoSecondsRemaining = Int(ceil(deadline.timeIntervalSinceNow))
        undoCountdownTask = Task { [weak self] in
            while !Task.isCancelled, let self {
                // Recompute after each wake so suspending the app cannot extend the window.
                let remaining = min(undoWindow, max(0, deadline.timeIntervalSinceNow))
                undoSecondsRemaining = Int(ceil(remaining))
                guard undoSecondsRemaining > 0 else { return }
                try? await Task.sleep(for: .seconds(remaining - Double(undoSecondsRemaining - 1)))
            }
        }
    }

    /// Only a matching receipt lets the poster return to review and post again.
    func undoPost() async {
        guard !isUndoing, let gigId = createdGigId, let deadline = undoDeadline, undoSecondsRemaining > 0 else { return }
        undoCountdownTask?.cancel()
        undoSecondsRemaining = 0
        undoDeadline = nil
        guard deadline > Date() else {
            errorMessage = "Time to undo ran out. Open your task to check its status."
            return
        }
        isUndoing = true
        defer { isUndoing = false }
        do {
            let receipt: GigUndoResponse = try await api.request(GigsEndpoints.undoGig(gigId: gigId))
            guard receipt.gigId == gigId else { throw APIError.invalidResponse }
            createdGigId = nil
            alreadyPosted = nil
            // The id stays with the task that was taken back: posting again is a new one.
            form.requestId = nil
            Task { await instructionSaver.forget() }
            transition(to: .review)
            infoMessage = "Task undone"
        } catch {
            if (error as? APIError)?.isPlainNo == true {
                errorMessage = "This task couldn't be undone. Open it to check its status."
            } else {
                errorMessage = "We couldn't confirm Undo. Check My Tasks before posting again."
            }
        }
    }

    /// Assemble the `POST /api/gigs/magic-post` body from the form.
    /// Returns nil if any required field is missing —
    /// `primaryEnabled(...)` should have caught it but we double-check
    /// before sending. Delegates to `GigMagicPostBuilder` (P6c) so the
    /// feed's offline-draft retry shares the exact assembly.
    func buildMagicPostBody() -> MagicPostBody? {
        GigMagicPostBuilder.body(
            from: form,
            privacyLevel: magicDraft?.privacyLevel ?? "exact_after_accept",
            aiConfidence: draftConfidence,
            aiDraft: magicDraft
        )
    }
}

extension GigComposeViewModel {
    // MARK: - Chrome derivation

    private func progressLabel(for step: GigComposeStep) -> WizardProgressLabel {
        if let stepNumber = number(of: step) {
            return .stepOf(current: stepNumber, total: steps.count)
        }
        return .hidden
    }

    private func progressFraction(for step: GigComposeStep) -> Double? {
        guard let stepNumber = number(of: step) else { return nil }
        return Double(stepNumber) / Double(steps.count)
    }

    private func leadingControl(for step: GigComposeStep) -> WizardLeadingControl {
        switch step {
        case .describe, .success: .close
        case .fillGaps, .includes, .budget, .review: .back
        }
    }

    private func primaryCTALabel(for step: GigComposeStep) -> String {
        switch step {
        case .describe:
            form.composeMode == .magic
                ? "Review & post →"
                // Manual path: the disabled CTA carries the nudge copy
                // until a tile is selected.
                : (form.category == nil ? "Pick a category to continue" : "Continue")
        case .includes: "Next"
        case .budget where usesScope: "Review task"
        case .fillGaps, .budget: "Continue"
        case .review: form.reply == .notThere && errorMessage != nil ? "Try again" : "Post task"
        case .success: alreadyPosted?.canEdit == true ? "Edit task" : "View task"
        }
    }

    private func secondaryCTA(for step: GigComposeStep) -> WizardSecondaryCTA? {
        switch step {
        case .success:
            WizardSecondaryCTA(label: "Done", identifier: "composeGigDone")
        case .describe where form.composeMode == .magic:
            // Ghost beside the primary CTA → manual picker.
            WizardSecondaryCTA(
                label: "Pick category",
                identifier: "gigCompose.cta.pickCategory",
                icon: .layoutGrid
            )
        case .includes:
            WizardSecondaryCTA(label: "Skip this", identifier: "gigCompose.cta.skipIncludes")
        case .budget where usesScope, .review where usesScope:
            WizardSecondaryCTA(label: "Save draft", identifier: "gigCompose.cta.saveDraft")
        default:
            nil
        }
    }

    private func primaryEnabled(for step: GigComposeStep) -> Bool {
        switch step {
        case .describe:
            // Magic: enabled once an archetype is detected. Manual:
            // enabled once a category tile is selected.
            form.composeMode == .magic ? form.detectedArchetype != nil : form.category != nil
        case .fillGaps:
            hasValidFillGaps
        case .includes:
            includes.answer != nil
        case .budget:
            form.pricing.isComplete(for: priceStyle)
        case .review:
            // P15.5 — don't allow posting while a photo upload is still
            // settling (the URL wouldn't make it into `attachments`).
            buildMagicPostBody() != nil && !hasUploadsInFlight
        case .success:
            createdGigId != nil
        }
    }

    private var dirtyForCloseConfirm: Bool {
        currentStep != .success && (form.hasAnyData || isLoadingPhotos || !attachments.isEmpty)
    }

    // MARK: - Helpers

    /// Strip everything except digits + a single decimal point. Empty
    /// strings stay empty so the placeholder shows.
    private func sanitizeBudget(_ raw: String) -> String {
        var seenDot = false
        var out = ""
        for char in raw {
            if char.isNumber {
                out.append(char)
            } else if char == "." && !seenDot {
                out.append(char)
                seenDot = true
            }
        }
        return out
    }
}

private extension GigComposeViewModel {
    /// Fill-gaps gate: valid basics, plus the conditional When/Where
    /// rules. Unset schedule/location are allowed — magic-post defaults
    /// them ("flexible" + no location) — but a chosen one-time schedule
    /// needs its date and a chosen "a place" needs the full address.
    var hasValidFillGaps: Bool {
        let title = form.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let desc = form.description.trimmingCharacters(in: .whitespacesAndNewlines)
        let basics = title.count >= GigComposeLimits.titleMin
            && title.count <= GigComposeLimits.titleMax
            && desc.count >= GigComposeLimits.descriptionMin
            && desc.count <= GigComposeLimits.descriptionMax
            && form.photoIds.count <= GigComposeLimits.maxPhotos
            // P15.5 — Continue waits for in-flight photo uploads (the
            // grid shows an "uploading" hint while this gate is closed).
            && !hasUploadsInFlight
        return basics && hasValidSchedule && hasValidLocation && hasValidModules
    }

    /// Module-level gate. Only the pro-service deposit is conditional
    /// today: toggling "Require deposit" on demands a positive amount
    /// (mirrors RN's deposit validation).
    var hasValidModules: Bool {
        guard activeModuleGroup == .proService else { return true }
        return form.proServiceDetails?.isDepositAmountMissing != true
    }

    var hasValidSchedule: Bool {
        guard let type = form.scheduleType else { return true }
        if type == .oneTime {
            guard let iso = form.scheduledStartISO,
                  let date = ISO8601DateFormatter().date(from: iso)
            else { return false }
            return date.timeIntervalSinceNow > 0
        }
        return true
    }

    /// Where is required, as on Android and web: without it an in-person
    /// task is stored with no place and never shows to neighbors.
    var hasValidLocation: Bool {
        guard let mode = form.locationMode else { return false }
        switch mode {
        case .virtual:
            return true
        case .yourAddress:
            return form.homeAddress?.hasPoint == true
        case .aPlace:
            return form.placeAddress.isComplete && form.placeAddress.hasPoint
        }
    }
}

extension GigComposeViewModel {
    /// Why "Continue" rests, where nothing on the page says it: from the chat a task comes without its place.
    var gapWords: String? {
        guard usesScope, currentStep == .fillGaps else { return nil }
        if form.locationMode == nil { return "To go on, choose where the job is." }
        return hasValidSchedule ? nil : "To go on, choose a time that is still ahead."
    }
}

// MARK: - Location: address suggestions and the primary Home

extension GigComposeViewModel {
    func retryPlaceSearch() {
        searchPlaces(for: form.placeAddress.line1)
    }

    /// Resolve a picked suggestion (`POST /api/geo/resolve`) into the
    /// Street, City, State, ZIP and point.
    func selectPlaceSuggestion(_ suggestion: GeoSuggestion) {
        guard placeSuggestions.contains(suggestion) else { return }
        cancelPlaceSearch(keepingSuggestions: true)
        let revision = placeRevision
        isFindingPlace = true
        placeTask = Task {
            defer { if placeRevision == revision { isFindingPlace = false } }
            do {
                let response: GeoResolveResponse = try await api.request(
                    GeoEndpoints.resolve(suggestionId: suggestion.suggestionId)
                )
                guard placeRevision == revision else { return }
                let normalized = response.normalized
                guard let latitude = normalized.latitude, let longitude = normalized.longitude,
                      !(latitude == 0 && longitude == 0) else { throw APIError.invalidResponse }
                let street = normalized.address?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                form.placeAddress = GigComposePlaceAddress(
                    line1: street.isEmpty ? suggestion.primaryText : street,
                    city: normalized.city ?? "",
                    state: normalized.state ?? "",
                    zip: normalized.zipcode ?? "",
                    latitude: latitude,
                    longitude: longitude
                )
                placeSuggestions = []
            } catch is CancellationError {
                return
            } catch {
                guard placeRevision == revision else { return }
                placeSearchError = "Couldn't load that address. Try again."
            }
        }
    }

    /// `yourAddress` posts at the primary Home's saved point
    /// (`GET /api/homes/primary`), as the web composer does.
    func loadHomeAddress() {
        guard !isLoadingHome else { return }
        isLoadingHome = true
        homeAddressError = nil
        Task {
            defer { isLoadingHome = false }
            do {
                let response: PrimaryHomeResponse = try await api.request(HomesEndpoints.primary())
                guard let card = response.home else {
                    homeAddressError = "There's no home on your account yet. Use \"A place\" for this task."
                    return
                }
                guard let point = card.location, !(point.latitude == 0 && point.longitude == 0) else {
                    homeAddressError = "Your home's location isn't on file yet. Use \"A place\" for this task."
                    return
                }
                let street = [card.home.address, card.home.address2].compactMap(\.self).joined(separator: " ")
                form.homeAddress = GigComposePlaceAddress(
                    line1: street.trimmingCharacters(in: .whitespacesAndNewlines),
                    city: card.home.city ?? "",
                    state: card.home.state ?? "",
                    zip: card.home.zipcode ?? "",
                    latitude: point.latitude,
                    longitude: point.longitude,
                    homeId: card.id
                )
            } catch {
                homeAddressError = "Couldn't load your home address. Try again."
            }
        }
    }

    private func searchPlaces(for text: String) {
        cancelPlaceSearch()
        let query = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard query.count >= 3 else { return }
        let revision = placeRevision
        isFindingPlace = true
        // Nearby first: the person's own home's area (founder 2026-11-17), looked up beside the search.
        placeSearchArea.find()
        placeTask = Task {
            defer { if placeRevision == revision { isFindingPlace = false } }
            do {
                try await Task.sleep(for: .milliseconds(300))
                let response: GeoAutocompleteResponse = try await api.request(
                    GeoEndpoints.autocomplete(query: query, near: placeSearchArea.point)
                )
                guard placeRevision == revision else { return }
                placeSuggestions = response.suggestions
                if response.suggestions.isEmpty {
                    placeSearchError = "No matching addresses. Try a more complete address."
                }
            } catch is CancellationError {
                return
            } catch {
                guard placeRevision == revision else { return }
                placeSearchError = "Address search is unavailable. Try again."
            }
        }
    }

    private func cancelPlaceSearch(keepingSuggestions: Bool = false) {
        placeRevision += 1
        placeTask?.cancel()
        placeTask = nil
        isFindingPlace = false
        placeSearchError = nil
        if !keepingSuggestions { placeSuggestions = [] }
    }
}

/// A Home seasonal-checklist item whose "Hire" opened the wizard.
public struct GigChecklistLink: Hashable, Sendable {
    public let homeId: String
    public let itemId: String

    public init(homeId: String, itemId: String) {
        self.homeId = homeId
        self.itemId = itemId
    }
}

// MARK: - Steps listed beside the wizard on a big screen

extension GigComposeViewModel: WizardStepNaming {
    /// The steps' short names, listed down the left of the wizard on a big screen (`WizardShell`).
    var stepNames: [String] {
        asksWhatItIncludes ? Self.stepNameList.prefix(2) + ["What's included"] + Self.stepNameList.suffix(2) : Self.stepNameList
    }

    private static let stepNameList = ["Describe it", "Details", "Price", "Review"]
}
