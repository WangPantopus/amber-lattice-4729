//
//  BusinessClaimModel.swift
//  Pantopus
//
//  Drives find-your-business and prove-it (boards K1–K6) inside the create
//  wizard while `business_claim` is on, and on its own from the claim banner
//  of an unverified business. Calls the routes of build contract §5:
//  `GET /find`, `POST /enrich-preview`, `POST /create-full` (the draft), the
//  claim ladder's start/confirm pairs, then the page's own PATCH, hours,
//  location, catalog and publish routes for Confirm or fix.
//
//  Picking a result claims nothing. "This is my business" reads the full
//  public facts in the background, makes the draft (create mode) and starts
//  the fastest proof. Every refusal is said in place, with the next thing to
//  do (K5).
//

// swiftlint:disable file_length type_body_length

import Foundation
import Logging
import Observation

@Observable
@MainActor
final class BusinessClaimModel: WizardModel {
    // MARK: - State

    let mode: ClaimMode
    private(set) var step: ClaimStep = .find

    /// K1: what the person typed (name, phone or licence number).
    var query = "" {
        didSet { if query != oldValue { scheduleSearch() } }
    }

    private(set) var results: [BusinessFindCandidate] = []
    private(set) var isSearching = false
    private(set) var searchFailure: String?
    private(set) var searchedQuery: String?
    private(set) var searchedNearby = false

    // K2
    private(set) var candidate: BusinessFindCandidate?
    private(set) var preview: BusinessEnrichPreview?

    // The business being proved: the draft made on "This is my business", or the existing one.
    private(set) var businessId: String?
    private var createdLocationId: String?

    // K3 / K5 / K6
    private(set) var proof: ClaimProof?
    private(set) var start: ClaimStartResponse?
    private(set) var startedAt: Date?
    var code = "" {
        didSet {
            if code != oldValue, refusal?.code == "wrong_code" { refusal = nil }
        }
    }

    var domainEmail = ""
    private(set) var refusal: ClaimRefusal?
    /// The last proof tried by phone, for K6's "Back to the phone code".
    private(set) var phoneProofTried: ClaimProof?
    var otherWayChoice: ClaimProof?
    private(set) var isWorking = false

    /// A postcard mailed earlier for this business, whose code can be entered now (claim mode).
    private(set) var pendingPostcard: ClaimPendingProof?

    // K4
    private(set) var result: ClaimResult?
    var page = ClaimPageDraft()
    private(set) var saveFailure: String?

    var pendingEvent: ClaimOutboundEvent?

    // MARK: - Init

    private let api: APIClient
    private let logger = Logger(label: "app.pantopus.ios.BusinessClaim")
    private var searchTask: Task<Void, Never>?
    private var previewTask: Task<BusinessEnrichPreview?, Never>?
    private var area: (latitude: Double, longitude: Double)?
    private var areaLoaded = false

    init(mode: ClaimMode, api: APIClient = .shared) {
        self.mode = mode
        self.api = api
        if case let .claimExisting(businessId) = mode { self.businessId = businessId }
    }

    /// Results lean toward the person's own area: their Home's point when the app knows one.
    func loadArea() async {
        guard !areaLoaded else { return }
        areaLoaded = true
        await loadPendingPostcard()
        area = await AddressSuggestions.anyHomePoint()
    }

    /// Claim mode: a postcard on its way (or arrived) from an earlier visit.
    private func loadPendingPostcard() async {
        guard let existingBusinessId,
              let status: ClaimStatusResponse = try? await api.request(BusinessClaimEndpoints.status(businessId: existingBusinessId))
        else { return }
        pendingPostcard = status.pending.first { $0.method == ClaimProof.mailCode.rawValue }
    }

    /// "Enter the code from your postcard".
    func enterPostcardCode() {
        guard let pendingPostcard else { return }
        proof = .mailCode
        start = ClaimStartResponse(pending: pendingPostcard)
        startedAt = Date()
        code = ""
        refusal = nil
        move(to: .prove)
    }

    // MARK: - WizardModel

    var chrome: WizardChrome {
        WizardChrome(
            title: mode == .create ? "Create business" : "Verify business",
            progressLabel: .stepOf(current: step.stepNumber, total: ClaimStep.totalSteps),
            progressFraction: Double(step.stepNumber) / Double(ClaimStep.totalSteps),
            leading: step == .find ? .close : .back,
            primaryCTALabel: primaryLabel,
            primaryCTAEnabled: primaryEnabled,
            primaryCTAIdentifier: "businessClaim.primary",
            primaryCTAStyle: step == .find ? .outlined : .filled,
            secondaryCTA: secondaryCTA,
            secondaryCTAPlacement: step == .confirm ? .beside : .belowAsLink,
            isSubmitting: isWorking,
            dirty: step != .find || !query.isEmpty,
            showsProgressBar: true
        )
    }

    func leadingTapped() {
        switch step {
        case .find:
            pendingEvent = .dismiss
        case .isThisYou:
            backToFind()
        case .prove:
            // The draft stays; going back shows the record again.
            move(to: .isThisYou)
        case .otherWays:
            move(to: start != nil || phoneProofTried != nil ? .prove : .isThisYou)
        case .confirm:
            // Proved is proved: back from Confirm or fix leaves for the dashboard instead of re-proving.
            if let businessId { pendingEvent = .openBusiness(businessId: businessId) } else { move(to: .otherWays) }
        }
    }

    func discardConfirmed() {
        pendingEvent = .dismiss
    }

    func primaryTapped() {
        switch step {
        case .find:
            // Proving an existing page that no source lists: the document upload is the way left.
            if let existingBusinessId {
                pendingEvent = .openDocumentUpload(businessId: existingBusinessId)
            } else {
                pendingEvent = .enterManually
            }
        case .isThisYou:
            guard let candidate else { return }
            if candidate.alreadyClaimed, !candidate.claimedByThisBusiness {
                writeToSupport()
            } else if candidate.hasNoPhoneOnRecord, ClaimProof.offered(by: candidate).first?.isPhone != true {
                Task { await thisIsMine(goStraightToOtherWays: true) }
            } else {
                Task { await thisIsMine() }
            }
        case .prove:
            Task { await provePrimary() }
        case .otherWays:
            Task { await continueOtherWay() }
        case .confirm:
            Task { await savePage(publish: true) }
        }
    }

    func secondaryTapped() {
        switch step {
        case .find:
            break
        case .isThisYou:
            notMine()
        case .prove:
            openOtherWays()
        case .otherWays:
            if let phoneProofTried { Task { await startProof(phoneProofTried) } }
        case .confirm:
            Task { await savePage(publish: false) }
        }
    }

    func acknowledgeEvent() {
        pendingEvent = nil
    }

    // MARK: - K1 Find

    private func scheduleSearch() {
        searchTask?.cancel()
        let typed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard typed.count >= 2 else {
            results = []
            isSearching = false
            searchFailure = nil
            searchedQuery = nil
            return
        }
        isSearching = true
        searchTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard !Task.isCancelled else { return }
            await self?.search(typed)
        }
    }

    func retrySearch() {
        scheduleSearch()
    }

    private func search(_ typed: String) async {
        let endpoint = BusinessClaimEndpoints.find(
            query: typed,
            latitude: area?.latitude,
            longitude: area?.longitude,
            businessId: existingBusinessId
        )
        do {
            let response: BusinessFindResponse = try await api.request(endpoint)
            guard query.trimmingCharacters(in: .whitespacesAndNewlines) == typed else { return }
            results = response.results
            searchFailure = nil
            searchedQuery = typed
            searchedNearby = area != nil
        } catch {
            guard query.trimmingCharacters(in: .whitespacesAndNewlines) == typed, !Task.isCancelled else { return }
            results = []
            searchedQuery = typed
            searchFailure = (error as? APIError).map(Self.searchFailureMessage) ?? "Search didn't work. Try again."
        }
        isSearching = false
    }

    func pick(_ candidate: BusinessFindCandidate) {
        self.candidate = candidate
        preview = nil
        previewTask?.cancel()
        previewTask = nil
        refusal = nil
        move(to: .isThisYou)
    }

    // MARK: - K2 Is this you?

    /// "None of these": back to the list, the query kept.
    func notMine() {
        candidate = nil
        backToFind()
    }

    private func backToFind() {
        refusal = nil
        move(to: .find)
    }

    func writeToSupport() {
        let fallback = "mailto:support@pantopus.com?subject=\(Self.supportSubject(candidate?.name))"
        let link = refusal?.supportURL ?? fallback
        if let url = URL(string: link) { pendingEvent = .openURL(url) }
    }

    /// "This is my business": read the page's facts in the background, make the draft, start the fastest proof.
    func thisIsMine(goStraightToOtherWays: Bool = false) async {
        guard let candidate, !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        refusal = nil
        startPreview(for: candidate)
        guard await ensureBusiness(for: candidate) else { return }
        let offered = ClaimProof.offered(by: candidate)
        if goStraightToOtherWays {
            otherWayChoice = offered.first { !$0.isPhone }
            move(to: .otherWays)
            return
        }
        guard let fastest = offered.first else { return }
        switch fastest {
        case .registryPhone, .catalogPhone:
            isWorking = false
            await startProof(fastest)
        case .domainEmail:
            proof = .domainEmail
            start = nil
            code = ""
            move(to: .prove)
        case .dnsTxt, .mailCode, .document:
            otherWayChoice = fastest
            move(to: .otherWays)
        }
    }

    private func startPreview(for candidate: BusinessFindCandidate) {
        guard previewTask == nil else { return }
        let api = api
        previewTask = Task {
            do {
                // The result's website, which may come from a listing tied to a record: the record alone has none.
                let website = candidate.websiteDomain?.claimTrimmed.map { "https://\($0)" }
                let preview: BusinessEnrichPreview = try await api.request(
                    BusinessClaimEndpoints.enrichPreview(
                        candidateId: candidate.candidateId,
                        source: candidate.source,
                        websiteURL: website
                    )
                )
                return preview
            } catch {
                return nil
            }
        }
    }

    /// The finished preview; nil when it failed (the page then fills from the result alone).
    private func awaitPreview() async -> BusinessEnrichPreview? {
        if let preview { return preview }
        let value = await previewTask?.value
        preview = value
        return value
    }

    /// Create mode makes the draft once; claim mode already has the business.
    private func ensureBusiness(for candidate: BusinessFindCandidate) async -> Bool {
        if businessId != nil { return true }
        guard case let .signedIn(user) = AuthManager.shared.state else {
            refusal = ClaimRefusal(status: 401, code: nil, message: "Sign in again to carry on.")
            return false
        }
        let username = await freeUsername(for: candidate.name)
        let location: CreateBusinessLocationPayload? = {
            guard let street = candidate.street, !street.isEmpty, let city = candidate.city, !city.isEmpty else { return nil }
            return CreateBusinessLocationPayload(
                address: street,
                city: city,
                state: candidate.state,
                zipcode: candidate.zipcode,
                country: "US"
            )
        }()
        let request = { (location: CreateBusinessLocationPayload?) in
            CreateBusinessFullRequest(
                name: String(candidate.name.prefix(CreateBusinessFieldLimits.maxName)),
                username: username,
                email: user.email,
                businessType: candidate.startingBusinessType.rawValue,
                categories: candidate.whatTheyDo.map { [String($0.prefix(CreateBusinessFieldLimits.maxCategory))] },
                location: location
            )
        }
        do {
            let response: CreateBusinessFullResponse
            do {
                response = try await api.request(BusinessesEndpoints.createBusinessFull(request(location)))
            } catch where location != nil && Self.isAddressRefusal(error) {
                // The street failed the server's address check: the draft is made without it, and Confirm or fix
                // asks for the address again (or a service area), where a refusal is said in place.
                response = try await api.request(BusinessesEndpoints.createBusinessFull(request(nil)))
            }
            businessId = response.business.id
            createdLocationId = response.locationId
            // The draft is made with the person's sign-in email (the account needs one); the server puts it on the
            // page as its public email. Take it off at once, so a personal address is never shown unasked; K4's
            // Email field fills only from the website or a listing (as on the web).
            _ = try? await api.request(
                BusinessesEndpoints.updateBusiness(businessId: response.business.id, body: UpdateBusinessRequest(publicEmail: "")),
                as: BusinessMutationMessageResponse.self
            )
            return true
        } catch {
            refusal = Self.refusal(from: error, fallback: "We couldn't start your page. Try again.")
            logger.error("claim draft create failed", metadata: ["error": .string(String(describing: error))])
            return false
        }
    }

    /// create-full's address check refused the street (`ADDRESS_REJECTED`, `ADDRESS_CONFLICT`).
    private static func isAddressRefusal(_ error: Error) -> Bool {
        guard case let .clientError(_, message) = error as? APIError else { return false }
        let code = APIError.code(in: message)
        return code == "ADDRESS_REJECTED" || code == "ADDRESS_CONFLICT"
    }

    /// A username from the business's name, made unique with a number when the plain one is taken.
    private func freeUsername(for name: String) async -> String {
        let base = Self.usernameBase(from: name)
        for suffix in ["", "_1", "_2", "_3", "_4", "_5"] {
            let candidate = String(base.prefix(CreateBusinessFieldLimits.maxUsername - suffix.count)) + suffix
            if let answer: UsernameAvailabilityDTO = try? await api.request(
                BusinessesEndpoints.checkUsername(username: candidate)
            ), answer.available {
                return candidate
            }
        }
        return String(base.prefix(30)) + "_" + String(Int.random(in: 100...999))
    }

    static func usernameBase(from name: String) -> String {
        let folded = name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: .current).lowercased()
        let underscored = folded.replacingOccurrences(of: "[^a-z0-9]+", with: "_", options: .regularExpression)
        let trimmed = underscored.trimmingCharacters(in: CharacterSet(charactersIn: "_"))
        let base = String(trimmed.prefix(30))
        return base.count >= 3 ? base : "biz_" + base
    }

    // MARK: - K3 Prove it

    /// Sends the code (or, for DNS and mail, asks for the token or the postcard).
    func startProof(_ proof: ClaimProof, channel: String = "sms") async {
        guard let businessId, let candidate, !isWorking else { return }
        isWorking = true
        defer { isWorking = false }
        refusal = nil
        self.proof = proof
        let endpoint: Endpoint
        switch proof {
        case .registryPhone, .catalogPhone:
            phoneProofTried = proof
            endpoint = BusinessClaimEndpoints.phoneStart(
                businessId: businessId,
                recordId: proof == .registryPhone ? candidate.targetRecordId : nil,
                catalogId: proof == .catalogPhone ? candidate.targetCatalogId : nil,
                channel: channel
            )
        case .domainEmail:
            endpoint = BusinessClaimEndpoints.domainStart(
                businessId: businessId,
                email: domainEmail.trimmingCharacters(in: .whitespacesAndNewlines),
                recordId: candidate.targetRecordId,
                catalogId: candidate.targetCatalogId
            )
        case .dnsTxt:
            endpoint = BusinessClaimEndpoints.dnsStart(
                businessId: businessId,
                recordId: candidate.targetRecordId,
                catalogId: candidate.targetCatalogId,
                domain: candidate.websiteDomain
            )
        case .mailCode:
            endpoint = BusinessClaimEndpoints.mailStart(
                businessId: businessId,
                recordId: candidate.targetRecordId,
                catalogId: candidate.targetCatalogId
            )
        case .document:
            pendingEvent = .openDocumentUpload(businessId: businessId)
            return
        }
        switch await send(endpoint, as: ClaimStartResponse.self) {
        case let .success(answer):
            start = answer
            startedAt = Date()
            code = ""
            move(to: .prove)
        case let .failure(refusal):
            self.refusal = refusal
            // A refusal at the start is said where it happened: on the code screen for a phone, on the form
            // for an email address, on the list of ways for the rest.
            if proof.isPhone || proof == .domainEmail { move(to: .prove) }
            if refusal.code == "record_linked" { move(to: .isThisYou) }
        }
    }

    /// The prove step's primary: Confirm a code, send the email code, or check the website.
    private func provePrimary() async {
        guard let proof else { return }
        if proof == .domainEmail, start == nil {
            await startProof(.domainEmail)
            return
        }
        switch refusal?.code {
        case "could_not_send":
            await startProof(proof, channel: start?.channel ?? "sms")
            return
        case "code_expired", "too_many_tries":
            await startProof(proof, channel: start?.channel ?? "sms")
            return
        default:
            break
        }
        await confirm()
    }

    var codeIsComplete: Bool {
        code.count == 6
    }

    /// Confirms the code (or, for DNS, that the line is on the website).
    func confirm() async {
        guard let businessId, let proof, let route = proof.route, let start, !isWorking else { return }
        if proof != .dnsTxt, !codeIsComplete { return }
        isWorking = true
        defer { isWorking = false }
        refusal = nil
        let endpoint = BusinessClaimEndpoints.confirm(
            businessId: businessId,
            method: route,
            evidenceId: start.evidenceId,
            code: proof == .dnsTxt ? nil : code
        )
        switch await send(endpoint, as: ClaimResult.self) {
        case let .success(answer):
            result = answer
            // A postcard entered on a later visit has no record in hand to fill a page from: the page is as it was.
            guard candidate != nil else {
                pendingEvent = .openBusiness(businessId: businessId)
                return
            }
            await fillPage()
            move(to: .confirm)
        case let .failure(refusal):
            self.refusal = refusal
        }
    }

    /// "Send it again" once the wait is over.
    func resend() async {
        guard let proof else { return }
        await startProof(proof, channel: start?.channel ?? "sms")
    }

    /// "Call me instead": the same code by a voice call to the same number.
    func callInstead() async {
        guard let proof = phoneProofTried ?? proof, proof.isPhone else { return }
        await startProof(proof, channel: "call")
    }

    /// Seconds until another code may be asked for; 0 when it may be now.
    func resendWait(now: Date = Date()) -> Int {
        guard let startedAt, let wait = start?.resendAfterS else { return 0 }
        return max(0, wait - Int(now.timeIntervalSince(startedAt)))
    }

    /// No more codes today (`too_many_codes` for the day, not the short cooldown).
    var outOfCodesToday: Bool {
        refusal?.code == "too_many_codes" && (refusal?.retryAfterS ?? 0) > 3600 || start?.sendsLeftToday == 0
    }

    // MARK: - K6 Other ways

    func openOtherWays() {
        guard let candidate else { return }
        let offered = otherWays(for: candidate)
        if otherWayChoice == nil || !offered.contains(otherWayChoice ?? .document) {
            otherWayChoice = offered.first
        }
        refusal = nil
        move(to: .otherWays)
    }

    /// The ways K6 lists: every offered way but the phone code just tried.
    func otherWays(for candidate: BusinessFindCandidate) -> [ClaimProof] {
        ClaimProof.offered(by: candidate).filter { $0 != phoneProofTried }
    }

    private func continueOtherWay() async {
        guard let choice = otherWayChoice else { return }
        switch choice {
        case .domainEmail:
            proof = .domainEmail
            start = nil
            code = ""
            refusal = nil
            move(to: .prove)
        default:
            await startProof(choice)
        }
    }

    /// "Skip for now": the draft stays, unproved, and the page can still be filled in.
    func skipForNow() async {
        guard businessId != nil else { return }
        result = nil
        await fillPage()
        move(to: .confirm)
    }

    // MARK: - K4 Confirm or fix

    /// The page as the record, the listing and the website give it; the owner's edits win from here on. Proving a
    /// page that exists keeps what it already says and takes from the sources only what it leaves blank, as the
    /// server's confirm does.
    private func fillPage() async {
        guard let candidate else { return }
        let preview = await awaitPreview()
        var filled = ClaimPagePrefill.page(candidate: candidate, preview: preview)
        filled.hasLocation = createdLocationId != nil
        if let existingBusinessId,
           let detail: BusinessDetailResponse = try? await api.request(BusinessesEndpoints.business(businessId: existingBusinessId)) {
            ClaimPagePrefill.keepExisting(&filled, detail: detail)
            filled.hasLocation = detail.profile?.primaryLocation != nil || !detail.locations.isEmpty
        }
        page = filled
    }

    func toggleCategory(_ chip: ClaimCategoryChip) {
        guard let index = page.categories.firstIndex(where: { $0.id == chip.id }) else { return }
        page.categories[index].isOn.toggle()
    }

    func addCategory(_ name: String) {
        let trimmed = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(CreateBusinessFieldLimits.maxCategory))
        guard !trimmed.isEmpty else { return }
        if let index = page.categories.firstIndex(where: { $0.id == trimmed.lowercased() }) {
            page.categories[index].isOn = true
        } else {
            page.categories.append(ClaimCategoryChip(name: trimmed, isOn: true))
        }
    }

    func toggleDayClosed(_ dayOfWeek: Int) {
        guard let index = page.hours.firstIndex(where: { $0.dayOfWeek == dayOfWeek }) else { return }
        page.hours[index].isClosed.toggle()
        if !page.hours[index].isClosed {
            if page.hours[index].openTime.isEmpty { page.hours[index].openTime = "09:00" }
            if page.hours[index].closeTime.isEmpty { page.hours[index].closeTime = "17:00" }
        }
        page.hoursFound = true
    }

    func setHours(dayOfWeek: Int, open: String, close: String) {
        guard let index = page.hours.firstIndex(where: { $0.dayOfWeek == dayOfWeek }) else { return }
        page.hours[index].isClosed = false
        page.hours[index].openTime = open
        page.hours[index].closeTime = close
        page.hoursFound = true
    }

    /// Why Publish can't go yet, said under the page; nil when it can.
    var pageProblem: String? {
        if page.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Add your business name." }
        if page.selectedCategories.isEmpty { return "Pick at least one thing you do." }
        for item in page.items where item.isIncluded {
            if item.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Name each service you keep." }
            if CatalogPrice.error(item.price, label: "price") != nil {
                return "Enter each price in dollars, like 15 or 15.50."
            }
        }
        if page.servesAtAddress, !page.street.isEmpty, page.city.isEmpty { return "Add the city for your address." }
        return nil
    }

    private func savePage(publish: Bool) async {
        guard let businessId, !isWorking else { return }
        if let problem = pageProblem {
            saveFailure = problem
            return
        }
        isWorking = true
        defer { isWorking = false }
        saveFailure = nil
        do {
            try await ClaimPageSaver(api: api, businessId: businessId, knownLocationId: createdLocationId).save(page)
        } catch {
            saveFailure = Self.refusal(from: error, fallback: "Your page didn't save. Try again.").message
            logger.error("claim page save failed", metadata: ["error": .string(String(describing: error))])
            return
        }
        if publish {
            do {
                _ = try await api.request(
                    BusinessesEndpoints.publishBusiness(businessId: businessId),
                    as: BusinessMutationMessageResponse.self
                )
            } catch {
                saveFailure = Self.refusal(from: error, fallback: "Your page saved, but didn't publish. Try again.")
                    .message
                return
            }
        }
        pendingEvent = .openBusiness(businessId: businessId)
    }

    // MARK: - Derived

    var existingBusinessId: String? {
        if case let .claimExisting(businessId) = mode { return businessId }
        return nil
    }

    var isVerified: Bool {
        result?.verified == true
    }

    var activeProofIsPhone: Bool {
        proof?.isPhone == true
    }

    private var primaryLabel: String {
        switch step {
        case .find:
            return mode == .create ? "Mine isn't here. Enter it myself" : "Not listed? Upload a document"
        case .isThisYou:
            guard let candidate else { return "This is my business" }
            if candidate.alreadyClaimed, !candidate.claimedByThisBusiness { return "Write to support" }
            if candidate.hasNoPhoneOnRecord, ClaimProof.offered(by: candidate).first?.isPhone != true {
                return "Prove it another way"
            }
            return "This is my business"
        case .prove:
            if proof == .domainEmail, start == nil { return "Send the code" }
            switch refusal?.code {
            case "could_not_send": return "Try again"
            case "code_expired", "too_many_tries": return "Send a new code"
            default: break
            }
            return proof == .dnsTxt ? "Check my website" : "Confirm"
        case .otherWays:
            switch otherWayChoice {
            case .domainEmail: return "Continue with email"
            case .dnsTxt: return "Show me the line to add"
            case .registryPhone, .catalogPhone: return "Text me a code"
            case .mailCode: return "Mail me a code"
            case .document: return "Upload a document"
            case nil: return "Continue"
            }
        case .confirm:
            return "Publish"
        }
    }

    private var primaryEnabled: Bool {
        guard !isWorking else { return false }
        switch step {
        case .find:
            return true
        case .isThisYou:
            return candidate != nil
        case .prove:
            if proof == .domainEmail, start == nil {
                return AuthValidation.email(domainEmail) == nil
            }
            switch refusal?.code {
            case "could_not_send", "code_expired", "too_many_tries": return true
            case "too_many_codes", "record_linked", "no_phone_on_record", "proof_unavailable": return false
            default: break
            }
            if proof == .dnsTxt || proof == .mailCode && start == nil { return start != nil }
            return codeIsComplete
        case .otherWays:
            return otherWayChoice != nil
        case .confirm:
            return true
        }
    }

    private var secondaryCTA: WizardSecondaryCTA? {
        switch step {
        case .find:
            return nil
        case .isThisYou:
            return WizardSecondaryCTA(label: "None of these", identifier: "businessClaim.notMine")
        case .prove:
            return nil
        case .otherWays:
            guard phoneProofTried != nil else { return nil }
            return WizardSecondaryCTA(label: "Back to the phone code", identifier: "businessClaim.backToPhone")
        case .confirm:
            return WizardSecondaryCTA(label: "Save as draft", identifier: "businessClaim.saveDraft")
        }
    }

    private func move(to next: ClaimStep) {
        if next != .confirm { saveFailure = nil }
        step = next
    }

    // MARK: - Network

    /// One claim route, with its refusal read from the body: the sentence, the code and the numbers.
    private func send<Answer: Decodable>(_ endpoint: Endpoint, as _: Answer.Type) async -> Result<Answer, ClaimRefusal> {
        do {
            let response = try await api.requestDataResponse(endpoint, includingForbidden: true)
            let status = response.response.statusCode
            guard (200..<300).contains(status) else {
                return .failure(ClaimRefusal.from(status: status, body: response.data, fallback: Self.genericRefusal))
            }
            return try .success(JSONDecoder().decode(Answer.self, from: response.data))
        } catch {
            return .failure(Self.refusal(from: error, fallback: Self.genericRefusal))
        }
    }

    private static let genericRefusal = "Something went wrong. Try again."

    static func refusal(from error: Error, fallback: String) -> ClaimRefusal {
        guard let apiError = error as? APIError else {
            return ClaimRefusal(status: 0, code: nil, message: fallback)
        }
        switch apiError {
        case let .clientError(status, message):
            return ClaimRefusal.from(status: status, body: message?.data(using: .utf8), fallback: fallback)
        case let .server(status, body):
            return ClaimRefusal.from(status: status, body: body.data(using: .utf8), fallback: fallback)
        case .notFound:
            return ClaimRefusal(status: 404, code: "not_found", message: "This isn't available right now.")
        case .transport:
            return ClaimRefusal(status: 0, code: nil, message: "Can't reach Pantopus. Check your connection.")
        default:
            return ClaimRefusal(status: 0, code: nil, message: apiError.errorDescription ?? fallback)
        }
    }

    private static func searchFailureMessage(_ error: APIError) -> String {
        switch error {
        case .transport: "Can't reach Pantopus. Check your connection."
        default: "Search didn't work. Try again."
        }
    }

    private static func supportSubject(_ name: String?) -> String {
        let subject = "Claim: \(name ?? "my business")"
        return subject.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "Claim"
    }
}
