//
//  ClaimOwnershipWizardViewModel.swift
//  Pantopus
//
//  Private manual evidence is uploaded once under its immutable retry identity.
//  Saving a document never approves a claim.
//
// swiftlint:disable file_length type_body_length

import Foundation
import Observation

/// Outbound events the wizard view must react to.
public enum ClaimOwnershipOutboundEvent: Sendable, Equatable {
    case dismiss
    case openClaimsList
    /// Someone else's verification already blocks this home — send the
    /// user to the "Find or Add Home" discovery surface so they can
    /// request to join instead. Mirrors RN
    /// `claim-owner/evidence.tsx:210` (`router.replace('/homes/find')`).
    case openFindHome
    /// Back from Stripe's page (VERIFY2): where the claim stands is the waiting room's to say.
    case openWaitingRoom
}

/// The manual document path and the separate request to a verified owner.
public enum ClaimStartMethod: String, Sendable, CaseIterable {
    /// VERIFY2: "Confirm with your ID", compared with the county's owner of record. Offered only with the newer screens.
    case confirmWithID
    case verifyOwnership
    case askVerifiedOwner
}

/// ViewModel backing `ClaimOwnershipWizardView`.
@Observable
@MainActor
final class ClaimOwnershipWizardViewModel: WizardModel {
    // MARK: - Published state

    private(set) var currentStep: ClaimOwnershipStep = .start
    /// This run's steps: the variant's own, without the start where a document is all an open claim still needs (VERIFY2).
    private(set) var steps: [ClaimOwnershipStep] = []
    /// Which verification this run is performing. Drives the slot set,
    /// the wizard copy, and the `claim_type` sent on submit.
    let verificationType: ClaimVerificationType
    /// Selected `evidence_type` for slots that accept several document
    /// kinds (residency). `nil` until the user picks one.
    var selectedDocumentType: String?
    private var storedSlots: [ClaimEvidenceSlot: ClaimSlotUiState] = [:]
    var slots: [ClaimEvidenceSlot: ClaimSlotUiState] {
        evidenceClient.isCurrent ? storedSlots : [:]
    }

    var hasCurrentSession: Bool {
        evidenceClient.isCurrent
    }

    /// No address-verification verdict is inferred from a selected filename.
    var addressMatches: [ClaimEvidenceSlot: ClaimAddressMatch] = [:]
    var note: String = ""
    private(set) var startContent: ClaimOwnershipStartContent
    private(set) var isSubmitting: Bool = false
    private(set) var submitError: String?
    /// The last document for this Home wasn't approved, and from when another can be sent; nil once it can.
    private(set) var waitWords: String?
    var pendingEvent: ClaimOwnershipOutboundEvent?

    // MARK: - Start-step method picker (A12.3)

    /// `has_verified_owner && !is_member` from
    /// `GET /api/homes/:id/public-profile` — the exact condition RN uses
    /// at `src/app/homes/[id]/claim-owner/index.tsx:52`.
    private(set) var hasVerifiedOwner: Bool = false
    private(set) var isMember: Bool = false
    /// Only render the "ask a verified owner" option when the home has a
    /// verified owner AND the viewer is not already a member. Never with the
    /// newer screens: it would say that someone here is verified.
    var showsAskVerifiedOwner: Bool {
        hasVerifiedOwner && !isMember && !saysNothingOfOthers
    }

    /// VERIFY2, as on Android: the claim says nothing of whether anyone else owns or claims this home.
    private var saysNothingOfOthers: Bool {
        ownerOptions != nil
    }

    var selectedStartMethod: ClaimStartMethod = .verifyOwnership

    // MARK: - Confirm with your ID (VERIFY2)

    /// The server's answer for this Home while it wants the newer screens; nil keeps the start step as it was.
    private(set) var ownerOptions: HomeVerifyOptions?
    /// The person picked a way themselves: an answer that comes later doesn't change it.
    private var pickedStartMethod = false
    /// Why the ID check couldn't start, shown on the start step.
    private(set) var idStartError: String?
    /// Opens Stripe's page in an in-app browser, as the waiting room does.
    private let webPresenter: any ConnectWebPresenting

    /// "Confirm with your ID" comes before the document. Someone the server doesn't know as an owner yet says so by
    /// claiming the home here; once the ID is done, only the document is left.
    var offersID: Bool {
        guard verificationType == .owner, let ownerOptions else { return false }
        guard let owner = ownerOptions.owner else { return true }
        return owner.idCheckAvailable && (owner.state == .canStart || owner.state == .idNeeded)
    }

    private func take(_ options: HomeVerifyOptions?) {
        ownerOptions = options?.isV2 == true ? options : nil
        guard currentStep == .start, !isSubmitting else { return }
        if !showsAskVerifiedOwner, selectedStartMethod == .askVerifiedOwner { selectedStartMethod = .verifyOwnership }
        if offersID {
            if !pickedStartMethod { selectedStartMethod = .confirmWithID }
        } else if selectedStartMethod == .confirmWithID {
            selectedStartMethod = .verifyOwnership
        }
    }

    private func loadOwnerOptions() async {
        guard verificationType == .owner else { return }
        await take(HomeVerifyOptionsStore.shared.load(homeId: homeId))
    }

    /// "Continue to Stripe": files the claim if none is open, opens Stripe's page, then the claim's waiting room.
    func confirmWithID() async {
        guard canPick, offersID else { return }
        guard isOnlineProvider() else {
            idStartError = "You're offline. Try again when you're back online."
            return
        }
        let client = evidenceClient
        isSubmitting = true
        idStartError = nil
        defer { isSubmitting = false }
        do {
            guard let claimId = try await openClaim(client) else { return }
            let started: ClaimIdentityCheckStartResponse = try await api.request(
                HomesEndpoints.startClaimIdentityCheck(homeId: homeId, claimId: claimId)
            )
            if let url = StripeIdentityPage.url(started.verificationUrl) { await webPresenter.present(url: url) }
            HomeVerifyOptionsStore.shared.changed(homeId: homeId)
            pendingEvent = .openWaitingRoom
        } catch {
            if client.isCurrent, Self.isBlockedByOtherClaim(error) {
                blockedByOtherClaimPrompt = blockedByOtherClaimCopy
            } else {
                idStartError = Self.idStartMessage(error)
            }
        }
    }

    /// The server's own words for a refusal; it never names another person.
    private static func idStartMessage(_ error: any Error) -> String {
        if case .transport = error as? APIError { return "Can't reach Pantopus. Check your connection." }
        if error is APIError { return WaitingRoomViewModel.identityFailureMessage(error) }
        return HomeClaimReviewError.message(for: error)
    }

    /// True while `POST /:id/request-household-from-owner` is in flight.
    private(set) var isSendingAskRequest: Bool = false
    /// Success copy shown in a confirm alert; dismissing it closes the wizard.
    private(set) var askRequestConfirmation: String?
    /// Failure copy shown in an alert; dismissing it keeps the wizard open.
    private(set) var askRequestError: String?

    /// Non-nil when the claim POST came back 409 (or with a nil claim
    /// id) because another person's verification already owns this
    /// home. The view shows an alert whose "Search homes" action opens
    /// the Find-or-Add-Home discovery route.
    private(set) var blockedByOtherClaimPrompt: String?

    /// Non-nil when the backend's `routing_classification` needs the
    /// claimant to acknowledge something before their evidence goes up.
    /// The view renders it as a single-action "Continue" alert, matching
    /// RN's blocking `Alert.alert(…, [{ text: 'Continue' }])`
    /// (`claim-owner/evidence.tsx:223-241`).
    private(set) var routingWarning: ClaimRoutingWarning?

    /// Describes the pending manual submission without implying verification.
    private(set) var submissionOutcomeNote: String?

    // MARK: - A bill read at once (FASTVERIFY phase 4)

    /// "Bill check": the residency upload as a photo of a bill, read at once by the server, while the server offers
    /// the bill check here (`verify-options`, `home_fast_verify_document`). Off: today's upload, unchanged. Asked again as
    /// the step opens, before anything can be picked (`askForBillCheck`).
    private(set) var isBillCheck: Bool
    /// VERIFY2, from "Keeping your address private": only a person at Pantopus reads this document, so it is today's
    /// upload even where a bill would be read at once.
    let readByPerson: Bool
    /// What the page says is what happens: only "Bill check" says that Pantopus AI reads the document, so whatever the
    /// ordinary page sends is for a person alone, also when the server's answer didn't come in time.
    private var onlyAPersonReads: Bool {
        readByPerson || (verificationType == .residency && !isBillCheck)
    }

    /// How long the step waits for the server's word before it opens as the ordinary upload.
    private static let billCheckWait: Duration = .seconds(4)
    /// The server's read of the uploaded bill: `verified`, `needs_review` or `unreadable`.
    private(set) var billResult: String?

    /// The success step's note after an upload. A bill the server couldn't read at all: the sheet offers another
    /// photo (the web's words); one it wasn't sure of goes to a person (SPEC 6).
    /// A claim on a Home that already has an owner says who reviews it and what the owner sees (the web's words).
    static func outcomeNote(isBillCheck: Bool, billResult: String?, homeHasOwner: Bool = false) -> String {
        if homeHasOwner {
            return "Someone already owns this home on Pantopus, so Pantopus reviews your claim. "
                + "The current owner knows a claim was made, but can’t see your documents."
        }
        return switch (isBillCheck, billResult) {
        case (true, "unreadable"?): "We couldn't read this photo. Take another one, or verify another way."
        case (true, .some(_)): "We couldn't read this clearly, so a person will review it. You can also verify another way."
        default: "Your private document is saved as pending evidence. "
            + "A reviewer must inspect it before making a separate claim decision."
        }
    }

    /// The server routing classification is retained through a retry.
    private var routingClassification: String?
    /// True once the user tapped "Continue" on the routing warning, so a
    /// resumed submit doesn't re-prompt.
    private var acknowledgedRoutingWarning = false

    /// RN sends different copy per variant
    /// (`claim-owner/evidence.tsx:206-212`).
    private var blockedByOtherClaimCopy: String {
        if verificationType == .residency {
            return "Someone else's verification is already in progress for this home, so you can't "
                + "upload documents on this path. Search for the home and request to join, or ask "
                + "your household for an invite."
        }
        return "Someone else's verification is already in progress for this home, so you can't upload "
            + "documents here. Search for this home and request to join the household, or use "
            + "Support if you believe this is wrong."
    }

    /// Server-side claim id once `POST /ownership-claims` succeeds. Held
    /// across retry attempts so a partial-success → retry doesn't create
    /// a duplicate claim row server-side.
    private var pendingClaimId: String?
    /// Stable private upload reservations are retained with the selected bytes
    /// so a lost response can recover the same immutable upload.
    private var pendingUploadIDs: [ClaimEvidenceSlot: String] = [:]
    private var attemptedUploadSlots: Set<ClaimEvidenceSlot> = []
    private var evidenceClient: PrivateClaimEvidenceClient
    private let makeUploadId: () -> String
    private(set) var sessionReady = false
    private var canAct: Bool {
        sessionReady && evidenceClient.isCurrent && !isSubmitting
    }

    var canPick: Bool {
        canAct && attemptedUploadSlots.isEmpty
    }

    /// A photo that was dropped, or chosen from the library, is still coming in: it is the one to send, so sending waits
    /// for it.
    var isLoadingDrop = false
    var isLoadingPick = false
    private var isLoadingPhoto: Bool {
        isLoadingDrop || isLoadingPick
    }

    var needsUploadRecovery: Bool {
        canAct && !attemptedUploadSlots.isEmpty && currentStep != .success
    }

    func manageSavedDocuments() {
        guard needsUploadRecovery else { return }
        pendingEvent = .openClaimsList
    }

    func retire() {
        evidenceClient.retire()
        sessionReady = false
        storedSlots = [:]
        pendingUploadIDs = [:]
        attemptedUploadSlots = []
        pendingClaimId = nil
        note = ""
    }

    /// When Add Home hands off to this screen by replacing its own route, SwiftUI shows the screen
    /// twice for a moment and then takes one appearance away. Only the last disappearance means the
    /// person left, and the load runs on its own task: a cancelled request retires the evidence client.
    private var appearances = 0

    func appeared() {
        appearances += 1
        guard appearances == 1 else { return }
        Task { await load() }
        Task { await loadOwnerOptions() }
    }

    func disappeared() {
        appearances = max(appearances - 1, 0)
        if appearances == 0 { retire() }
    }

    /// Why the start step can't continue (the claim session or the Home didn't load), or nil.
    var startLoadError: String? {
        sessionReady ? nil : submitError
    }

    /// A failed load can be retried while the session that opened the wizard is still current.
    var canRetryLoad: Bool {
        startLoadError != nil && evidenceClient.isCurrent && !isSubmitting
    }

    func retryLoad() {
        guard canRetryLoad else { return }
        submitError = nil
        Task { await load() }
    }

    // MARK: - Init

    let homeId: String
    private let api: APIClient
    private let isOnlineProvider: @MainActor () -> Bool

    init(
        homeId: String,
        api: APIClient = .shared,
        uploader: MultipartUploader = .shared,
        startContent: ClaimOwnershipStartContent? = nil,
        verificationType: ClaimVerificationType = .owner,
        readByPerson: Bool = false,
        // Defaults to the live monitor in production. Tests inject a fixed
        // value so CI simulator reachability does not gate stubbed requests.
        evidenceClient: PrivateClaimEvidenceClient? = nil,
        makeUploadId: @escaping () -> String = { UUID().uuidString.lowercased() },
        webPresenter: (any ConnectWebPresenting)? = nil,
        isOnlineProvider: @escaping @MainActor () -> Bool = { NetworkMonitor.shared.isOnline }
    ) {
        self.homeId = homeId
        self.api = api
        self.evidenceClient = evidenceClient ?? PrivateClaimEvidenceClient(api: api, uploader: uploader)
        self.makeUploadId = makeUploadId
        self.webPresenter = webPresenter ?? ConnectWebPresenter()
        self.verificationType = verificationType
        self.isOnlineProvider = isOnlineProvider
        self.readByPerson = readByPerson
        isBillCheck = verificationType == .residency && !readByPerson
            && HomeVerifyOptionsStore.shared.cached(homeId: homeId)?.option(.document).map { $0.available && $0.fast == true } == true
        self.startContent = startContent ?? ClaimOwnershipStartContent(homeLabel: "This home", contestedClaim: nil)
        for slot in ClaimEvidenceSlot.allCases {
            storedSlots[slot] = .empty
        }
        steps = verificationType.steps
        currentStep = steps.first ?? .start
        // Residency requires an explicit document choice; ownership defaults to a deed. A bill check is a bill.
        selectedDocumentType = verificationType == .owner ? "deed" : (isBillCheck ? "utility_bill" : nil)
        if verificationType == .owner {
            take(HomeVerifyOptionsStore.shared.cached(homeId: homeId))
            if ownerOptions?.owner?.needsDocument == true {
                steps.removeAll { $0 == .start }
                currentStep = .upload
            }
        }
    }

    /// Slots this run requires — `verificationType.slots`.
    var activeSlots: [ClaimEvidenceSlot] {
        verificationType.slots
    }

    /// Document kinds the user must choose between before uploading.
    /// Empty when every active slot has a fixed `evidence_type`.
    var documentOptions: [ClaimDocumentOption] {
        activeSlots.flatMap(\.documentOptions)
    }

    /// True when the active slot set needs an explicit document-kind pick
    /// and the user hasn't made one yet.
    var needsDocumentTypeSelection: Bool {
        !documentOptions.isEmpty && selectedDocumentType == nil
    }

    func selectDocumentType(_ id: String) {
        guard canPick, documentOptions.contains(where: { $0.id == id }) else { return }
        if selectedDocumentType != id { pendingUploadIDs = [:] }
        selectedDocumentType = id
        submitError = nil
    }

    /// Resolves the `evidence_type` sent for a slot: fixed for owner
    /// slots, user-picked for the residency slot.
    func evidenceType(for slot: ClaimEvidenceSlot) -> String {
        slot.fixedBackendType ?? selectedDocumentType ?? slot.backendType
    }

    // MARK: - WizardModel

    /// 1-indexed position of `currentStep` inside the variant's step list.
    private var stepIndex: Int {
        (steps.firstIndex(of: currentStep) ?? 0) + 1
    }

    private var stepTotal: Int {
        confirmsWithID ? 2 : steps.count
    }

    private var startLabel: String {
        switch selectedStartMethod {
        case .askVerifiedOwner: "Send request"
        case .confirmWithID: HomeVerifyWords.continueToStripe
        case .verifyOwnership: "Start claim"
        }
    }

    /// The start step with "Confirm with your ID" picked: Stripe's page comes next, not a document.
    private var confirmsWithID: Bool {
        currentStep == .start && selectedStartMethod == .confirmWithID
    }

    var chrome: WizardChrome {
        switch currentStep {
        case .start:
            WizardChrome(
                title: verificationType.wizardTitle,
                progressLabel: .stepOf(current: stepIndex, total: stepTotal),
                progressFraction: Double(stepIndex) / Double(stepTotal),
                leading: .close,
                primaryCTALabel: startLabel,
                primaryCTAEnabled: canPick && !isSendingAskRequest,
                secondaryCTA: nil,
                isSubmitting: isSendingAskRequest || isSubmitting,
                // Once the user has filled any slot or typed a note on the
                // upload step, going back to Start must still surface the
                // discard-confirm so an X tap doesn't dump the in-memory
                // bytes silently.
                dirty: anySlotHasFile || !note.isEmpty,
                showsProgressBar: true
            )
        case .upload:
            WizardChrome(
                title: isBillCheck ? "Bill check" : verificationType.wizardTitle,
                progressLabel: .stepOf(current: stepIndex, total: stepTotal),
                progressFraction: Double(stepIndex) / Double(stepTotal),
                // A run that starts on Upload (residency) has nothing to go
                // back to — the leading control closes the wizard.
                leading: steps.first == .upload ? .close : .back,
                primaryCTALabel: isBillCheck ? "Use this photo" : (verificationType == .residency ? "Submit" : "Submit claim"),
                primaryCTAEnabled: canSubmit && !isSubmitting && !isLoadingPhoto,
                secondaryCTA: isBillCheck && anySlotHasFile && !isSubmitting
                    ? WizardSecondaryCTA(label: "Retake", identifier: "billCheck_retake") : nil,
                isSubmitting: isSubmitting,
                footerHint: isSubmitting ? "Waiting for upload to finish" : nil,
                dirty: anySlotHasFile || !note.isEmpty || isLoadingPhoto,
                showsProgressBar: true
            )
        case .success:
            WizardChrome(
                title: verificationType.wizardTitle,
                progressLabel: .hidden,
                progressFraction: nil,
                leading: .close,
                primaryCTALabel: "View status",
                primaryCTAEnabled: true,
                secondaryCTA: WizardSecondaryCTA(label: "Back to home", identifier: "claimOwnership_backToHome"),
                isSubmitting: false,
                dirty: false,
                showsProgressBar: false
            )
        }
    }

    func leadingTapped() {
        switch currentStep {
        case .start:
            pendingEvent = .dismiss
        case .upload:
            // Residency has no preceding step — close instead of popping
            // into a step this run never renders.
            if steps.first == .upload {
                pendingEvent = .dismiss
            } else {
                currentStep = .start
            }
        case .success:
            pendingEvent = .dismiss
        }
    }

    func discardConfirmed() {
        pendingEvent = .dismiss
    }

    func primaryTapped() {
        switch currentStep {
        case .start:
            switch selectedStartMethod {
            case .askVerifiedOwner: Task { await sendHouseholdRequest() }
            case .confirmWithID: Task { await confirmWithID() }
            case .verifyOwnership: currentStep = .upload
            }
        case .upload:
            Task { await submit() }
        case .success:
            pendingEvent = .openClaimsList
        }
    }

    // MARK: - Start step

    func selectStartMethod(_ method: ClaimStartMethod) {
        guard method != .askVerifiedOwner || showsAskVerifiedOwner, method != .confirmWithID || offersID else { return }
        guard !isSubmitting else { return }
        pickedStartMethod = true
        idStartError = nil
        selectedStartMethod = method
    }

    /// Resolve `has_verified_owner` / `is_member` so the start step can
    /// decide whether to render the "ask a verified owner" option, and
    /// replace the sample home label with the real address.
    func load() async {
        // Leaving retires the client. Coming back (from another tab, say) in the session that opened
        // the screen continues with a fresh one; after a sign-out or account switch it stays retired.
        if !evidenceClient.isCurrent, let renewed = evidenceClient.renewedInOpeningSession() {
            evidenceClient = renewed
        }
        let client = evidenceClient
        submitError = nil
        async let billCheckAsked: Void = askForBillCheck()
        do {
            let claims = try await client.claims()
            waitWords = claims.refused?.first { $0.homeId == homeId && $0.isResident == (verificationType == .residency) }?.waitsOnUpload
            // Nothing can be picked before the page knows who reads it.
            await billCheckAsked
            try client.requireCurrent()
            sessionReady = true
            let preview: HomePublicPreviewResponse?
            do {
                preview = try await api.request(HomeDiscoveryEndpoints.publicProfile(homeId: homeId)) as HomePublicPreviewResponse
            } catch APIError.forbidden {
                // A private Home shows nobody outside its household a preview, and the claim
                // doesn't need one: it starts on the ownership path under the generic label.
                preview = nil
            }
            try client.requireCurrent()
            if let preview, preview.home.id != homeId { throw APIError.invalidResponse }
            hasVerifiedOwner = preview?.hasVerifiedOwner == true
            isMember = preview?.isMember == true
            if let label = preview?.home.displayAddress, !label.isEmpty {
                startContent = ClaimOwnershipStartContent(
                    homeLabel: label,
                    contestedClaim: startContent.contestedClaim
                )
            }
            if !showsAskVerifiedOwner, selectedStartMethod == .askVerifiedOwner {
                selectedStartMethod = .verifyOwnership
            }
        } catch {
            // A load for a client this screen has since replaced must not touch the new one.
            guard client === evidenceClient else { return }
            // Any other failure stops here with its reason and a retry — never invent the flag.
            sessionReady = false
            submitError = HomeClaimReviewError.message(for: error)
            if !client.isCurrent { retire() }
        }
    }

    /// Whether a bill is read at once here, from the server as the step opens. Kept from before, the answer may be missing
    /// (opened from a link) or old (Pantopus AI switched off meanwhile).
    private func askForBillCheck() async {
        guard verificationType == .residency, !readByPerson else { return }
        let homeId = homeId
        let options = await withTaskGroup(of: HomeVerifyOptions?.self) { group in
            group.addTask { await HomeVerifyOptionsStore.shared.load(homeId: homeId) }
            group.addTask {
                try? await Task.sleep(for: Self.billCheckWait)
                return nil
            }
            defer { group.cancelAll() }
            return await group.next().flatMap(\.self)
        }
        let offered = options?.option(.document).map { $0.available && $0.fast == true } == true
        guard offered != isBillCheck, currentStep == .upload, !anySlotHasFile else { return }
        isBillCheck = offered
        selectedDocumentType = offered ? "utility_bill" : nil
    }

    /// `POST /api/homes/:id/request-household-from-owner` — notifies the
    /// home's verified owner(s) that a non-member wants to be added.
    func sendHouseholdRequest() async {
        guard canPick, !isSendingAskRequest else { return }
        if !isOnlineProvider() {
            askRequestError = "You're offline. Try again when you're back online."
            return
        }
        isSendingAskRequest = true
        defer { isSendingAskRequest = false }
        do {
            try evidenceClient.requireCurrent()
            _ = try await api.request(
                HomeDiscoveryEndpoints.requestHouseholdFromOwner(
                    homeId: homeId,
                    request: RequestHouseholdFromOwnerRequest(requestedIdentity: "owner")
                )
            ) as RequestHouseholdFromOwnerResponse
            try evidenceClient.requireCurrent()
            askRequestConfirmation = "Your household request was saved. Check its status before sending another."
        } catch {
            askRequestError = (error as? APIError)?.errorDescription ?? "Try again later."
        }
    }

    /// Dismiss the "Request sent" alert → close the wizard (RN pops back
    /// to the homes list on OK).
    func acknowledgeAskConfirmation() {
        askRequestConfirmation = nil
        pendingEvent = .dismiss
    }

    func acknowledgeAskError() {
        askRequestError = nil
    }

    /// "OK" on the blocked-claim alert — stay put.
    func dismissBlockedByOtherClaim() {
        blockedByOtherClaimPrompt = nil
    }

    /// "Search homes" on the blocked-claim alert.
    func openFindHomeFromBlockedClaim() {
        blockedByOtherClaimPrompt = nil
        pendingEvent = .openFindHome
    }

    func secondaryTapped() {
        // A bill check's "Retake" clears the photo; on success it's "Back to home".
        if currentStep == .upload, isBillCheck {
            remove(.residency)
            return
        }
        pendingEvent = .dismiss
    }

    // MARK: - Slot management

    func picked(_ slot: ClaimEvidenceSlot, file: ClaimPickedFile) {
        guard canPick, activeSlots.contains(slot) else { return }
        guard !file.data.isEmpty, file.sizeBytes <= CLAIM_FILE_MAX_BYTES,
              PrivateClaimEvidenceClient.allowedMIMEs.contains(file.mimeType) else {
            submitError = "Choose a PDF, text file or supported image of 25 MB or less."
            return
        }
        storedSlots[slot] = .picked(file: file)
        addressMatches[slot] = nil
        pendingUploadIDs[slot] = makeUploadId()
        submitError = nil
    }

    func remove(_ slot: ClaimEvidenceSlot) {
        guard canPick else { return }
        storedSlots[slot] = .empty
        addressMatches[slot] = nil
        pendingUploadIDs[slot] = nil
    }

    /// Surface a "file too large" error inline rather than letting the
    /// upload round-trip to a 413. Called by the picker when the user
    /// selects a file over `CLAIM_FILE_MAX_BYTES`.
    func fileTooLarge(for _: ClaimEvidenceSlot) {
        submitError = "That file is over 25 MB. Choose a smaller document."
    }

    func filePickFailed(_ error: any Error) {
        guard canPick else { return }
        submitError = error.localizedDescription
    }

    /// Every slot the active variant requires carries a file.
    var bothSlotsHaveFiles: Bool {
        activeSlots.allSatisfy { storedSlots[$0]?.hasFile == true }
    }

    var anySlotHasFile: Bool {
        activeSlots.contains { storedSlots[$0]?.hasFile == true }
    }

    /// Submit gate — files in every required slot, plus an explicit
    /// document-kind pick when the variant offers a choice.
    var canSubmit: Bool {
        canAct && bothSlotsHaveFiles && !needsDocumentTypeSelection
    }

    // MARK: - Submit

    func submit() async {
        guard canSubmit, !isSubmitting else { return }
        guard isOnlineProvider() else { submitError = "You're offline. Try again when you're back online."
            return
        }
        // The whole submission stays with the client it started with, so leaving mid-upload stops it
        // even if the screen comes back with a renewed client.
        let client = evidenceClient
        isSubmitting = true
        submitError = nil
        defer { isSubmitting = false }
        do {
            guard let claimId = try await openClaim(client) else { return }
            for slot in activeSlots {
                if case .uploaded = storedSlots[slot] { continue }
                guard let file = storedSlots[slot]?.pickedFile else { throw APIError.invalidResponse }
                let uploadId = pendingUploadIDs[slot] ?? makeUploadId()
                pendingUploadIDs[slot] = uploadId
                storedSlots[slot] = .uploading(file: file, fraction: 0)
                attemptedUploadSlots.insert(slot)
                do {
                    let record = try await client.upload(
                        homeId: homeId,
                        claimId: claimId,
                        uploadId: uploadId,
                        type: evidenceType(for: slot),
                        file: file,
                        readByPerson: onlyAPersonReads
                    )
                    try client.requireCurrent()
                    storedSlots[slot] = .uploaded(file: file, fileURL: record.id)
                } catch {
                    if client.isCurrent { storedSlots[slot] = .failed(file: file, message: "Upload unconfirmed. Retry this file.") }
                    throw error
                }
            }
            try client.requireCurrent()
            billResult = isBillCheck ? client.lastFastCheck : nil
            // A document sent or read changes what Place and the verify sheet say of this Home.
            HomeVerifyOptionsStore.shared.changed(homeId: homeId)
            submissionOutcomeNote = Self.outcomeNote(
                isBillCheck: isBillCheck,
                billResult: billResult,
                homeHasOwner: claimsOwnedHome
            )
            currentStep = .success
            Analytics.track(.ctaClaimOwnershipSubmit(result: .success))
        } catch {
            if client === evidenceClient {
                if client.isCurrent, Self.isBlockedByOtherClaim(error) {
                    blockedByOtherClaimPrompt = blockedByOtherClaimCopy
                } else {
                    submitError = HomeClaimReviewError.message(for: error)
                    if !client.isCurrent { retire() }
                }
            }
            Analytics.track(.ctaClaimOwnershipSubmit(result: .error))
        }
    }

    /// The claim this run is for: the person's open one here, or a new one. Nil when it stopped to say something first
    /// (someone else's verification blocks this home, or a warning to acknowledge).
    private func openClaim(_ client: PrivateClaimEvidenceClient) async throws -> String? {
        let claims = try await client.claims().claims
        if pendingClaimId == nil {
            // A closed page or lost create reply can rediscover the exact
            // user's existing open claim instead of duplicating it.
            let existing = claims
                .filter { $0.homeId == homeId && $0.claimType == verificationType.claimType && $0.status == "under_review" }
            guard existing.count <= 1 else { throw HomeClaimReviewError.snapshotChanged }
            pendingClaimId = existing.first?.id
        }
        if pendingClaimId == nil {
            let result = try await client.submit(homeId: homeId, type: verificationType.claimType)
            // No claim id is the server's opaque refusal (another verification in progress, a rental Home):
            // nothing was created, so say so as Android does rather than "the claim changed".
            guard let id = result.claim.id else {
                blockedByOtherClaimPrompt = blockedByOtherClaimCopy
                Analytics.track(.ctaClaimOwnershipSubmit(result: .error))
                return nil
            }
            guard UUID(uuidString: id) != nil else { throw HomeClaimReviewError.snapshotChanged }
            pendingClaimId = id
            routingClassification = result.claim.routingClassification
        }
        guard let claimId = pendingClaimId else { throw APIError.invalidResponse }
        // As on Android: say who else has a claim here, or owns it, before the document goes up;
        // Continue resumes this same claim (`acknowledgeRoutingWarning`).
        if verificationType != .residency, !saysNothingOfOthers, !acknowledgedRoutingWarning,
           let warning = Self.routingWarning(for: routingClassification) {
            routingWarning = warning
            return nil
        }
        return claimId
    }

    /// The claim POST's 409 when another person's verification already holds this home. It gets the
    /// same "Unable to submit / Search homes" prompt as the opaque refusal, as on Android.
    private static func isBlockedByOtherClaim(_ error: any Error) -> Bool {
        guard case let APIError.clientError(status, body) = error, status == 409 else { return false }
        return APIError.code(in: body) == "EXISTING_IN_FLIGHT_CLAIM"
    }

    /// "Continue" on the routing warning — resume the same submit with
    /// the already-created claim id.
    func acknowledgeRoutingWarning() {
        // Idempotent: SwiftUI fires both the button action and the
        // binding's dismiss, and a second resume would re-run submit.
        guard routingWarning != nil else { return }
        routingWarning = nil
        acknowledgedRoutingWarning = true
        Task { if confirmsWithID { await confirmWithID() } else { await submit() } }
    }

    func acknowledgePendingEvent() {
        pendingEvent = nil
    }

    // MARK: - Routing classification (parity contract — mirrored in Android)

    /// An ownership claim on a Home that already has an owner. The server says so when it files the claim; a claim
    /// picked up again carries no classification, so the Home's own preview answers.
    private var claimsOwnedHome: Bool {
        guard verificationType == .owner, !saysNothingOfOthers else { return false }
        return routingClassification.map { $0 == SubmitClaimResponse.RoutingClassification.challengeClaim } ?? hasVerifiedOwner
    }

    /// Pre-upload copy per `routing_classification` (the web's `claim-owner/evidence` page).
    static func routingWarning(for classification: String?) -> ClaimRoutingWarning? {
        switch classification {
        case SubmitClaimResponse.RoutingClassification.parallelClaim:
            ClaimRoutingWarning(
                title: "Another claim is pending",
                message: "Another person has a pending claim on this address. You can still submit "
                    + "your own claim. If you are part of the same household, the verified occupant "
                    + "may be able to invite you later."
            )
        case SubmitClaimResponse.RoutingClassification.challengeClaim:
            ClaimRoutingWarning(
                title: "Someone already owns this home",
                message: "Pantopus reviews your claim, and the current owner can’t see your documents."
            )
        default:
            nil
        }
    }
}

/// One blocking acknowledgement the claimant must clear before their
/// evidence is uploaded.
public struct ClaimRoutingWarning: Sendable, Equatable {
    public let title: String
    public let message: String

    public init(title: String, message: String) {
        self.title = title
        self.message = message
    }
}

extension ClaimOwnershipWizardViewModel: WizardStepNaming {
    /// The steps' short names, listed down the left of the wizard on a big screen (`WizardShell`).
    var stepNames: [String] {
        if confirmsWithID { return ["Your home", "Your ID"] }
        return steps.map { step in
            switch step {
            case .start: "Your home"
            case .upload: isBillCheck ? "Your bill" : "Your document"
            // A bill can verify the person at once, with nothing sent for review.
            case .success: isBillCheck ? "Done" : "Sent for review"
            }
        }
    }

    var uncountedStep: Int? {
        currentStep == .success ? stepTotal : nil
    }
}
