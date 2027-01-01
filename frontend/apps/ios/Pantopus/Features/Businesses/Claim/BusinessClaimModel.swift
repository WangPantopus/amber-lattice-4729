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

    /// K1, for a business on no list: its own website. Until something is typed here it holds a website typed in the search box.
    var website: String {
        get { typedWebsite ?? (Self.looksLikeWebsite(query) ? query.trimmingCharacters(in: .whitespacesAndNewlines) : "") }
        set {
            typedWebsite = newValue
            websiteFailure = nil
        }
    }

    private var typedWebsite: String?
    private(set) var isReadingWebsite = false
    private(set) var websiteFailure: String?

    // K2
    private(set) var candidate: BusinessFindCandidate?
    private(set) var preview: BusinessEnrichPreview?

    /// Claim mode: the business's own name, and the result the person said is this business though its name
    /// reads differently (K2 asks first).
    private(set) var existingName: String?
    private(set) var nameConfirmedFor: String?
    /// Claim mode: the page that exists, for the preview beside the steps on a big screen.
    private(set) var existing: BusinessDetailResponse?

    /// The business being proved: the draft made on "This is my business", or the existing one.
    private(set) var businessId: String?
    /// The draft's own username, for the preview: it was picked from the record's name and can't change later.
    private(set) var draftUsername: String?
    private var createdLocationId: String?
    /// Create mode: the result the draft was made for. Its username comes from that name and can't change later.
    private var draftFor: String?
    /// The result the proof state below belongs to; picking another starts the proof over.
    private var proofFor: String?
    /// No new code until then (`too_many_codes`): the day's three were sent, or one was sent just now.
    private(set) var codesLimitedUntil: Date?
    /// A code sent another way, waiting behind the email form; Back from the form brings it back.
    private var parked: ClaimProofInHand?

    // K3 / K5 / K6
    private(set) var proof: ClaimProof?
    private(set) var start: ClaimStartResponse?
    private(set) var startedAt: Date?
    /// Tries remaining on the current code once a wrong one has been checked; nil before the first miss.
    private(set) var triesLeft: Int?
    var code = "" {
        didSet {
            if code != oldValue, refusal?.code == "wrong_code" { refusal = nil }
            if code.isEmpty { refusedCode = nil }
        }
    }

    /// The code that didn't match, until the boxes are emptied: it isn't sent a second time.
    private var refusedCode: String?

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

    /// Claim mode: a postcard on its way (or arrived) from an earlier visit, and the business's own name.
    private func loadPendingPostcard() async {
        guard let existingBusinessId else { return }
        let api = api
        async let detail: BusinessDetailResponse? = try? api.request(BusinessesEndpoints.business(businessId: existingBusinessId))
        async let status: ClaimStatusResponse? = try? api.request(BusinessClaimEndpoints.status(businessId: existingBusinessId))
        existing = await detail
        existingName = existing?.business.name?.claimTrimmed
        pendingPostcard = await status?.pending.first { $0.method == ClaimProof.mailCode.rawValue }
    }

    /// "Enter the code from your postcard".
    func enterPostcardCode() {
        guard let pendingPostcard else { return }
        proof = .mailCode
        start = ClaimStartResponse(pending: pendingPostcard)
        startedAt = Date()
        triesLeft = nil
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
        // While a draft is made or a code is asked for, the screen stays: its answer belongs to this pick.
        guard !isWorking else { return }
        switch step {
        case .find:
            pendingEvent = .dismiss
        case .isThisYou:
            backToFind()
        case .prove:
            if proof == .domainEmail, start == nil, let parked {
                // Back from the email form: the code already sent another way is still there.
                restore(parked)
                move(to: .otherWays)
            } else {
                // The draft stays; going back shows the record again.
                move(to: .isThisYou)
            }
        case .otherWays:
            // Back to the code (or website line) only when one was started for the way in hand; never a code screen
            // for a way that didn't start.
            move(to: start != nil && proof != nil ? .prove : .isThisYou)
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
            // "Yes, it's this business" answers K2's question and goes on to the proof, as on the web.
            if asksIfSameBusiness { nameConfirmedFor = candidate.candidateId }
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
            if start != nil, proof?.isPhone == true {
                refusal = nil
                move(to: .prove)
            } else if let phoneProofTried {
                Task { await startProof(phoneProofTried) }
            }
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

    /// "joesbakery.com", "https://joes.shop/menu": something to open, not a name.
    static func looksLikeWebsite(_ text: String) -> Bool {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
            .range(of: #"^(https?://)?([a-z0-9-]+\.)+[a-z]{2,}([/?#]\S*)?$"#, options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// "Fill in my page": the server reads the website, and its result opens at "Is this you?". When a list already has a
    /// business with that website, both are shown and the owner says which is theirs.
    func readWebsite() async {
        let address = website.trimmingCharacters(in: .whitespacesAndNewlines)
        guard mode == .create, !address.isEmpty, !isReadingWebsite else { return }
        isReadingWebsite = true
        websiteFailure = nil
        defer { isReadingWebsite = false }
        let answer = await send(BusinessClaimEndpoints.fromWebsite(address), as: BusinessFindResponse.self)
        // Another result was picked, or the address changed, while the site was read.
        guard step == .find, website.trimmingCharacters(in: .whitespacesAndNewlines) == address else { return }
        switch answer {
        case let .success(response):
            if response.results.count > 1 {
                searchTask?.cancel()
                isSearching = false
                searchFailure = nil
                results = response.results
                searchedNearby = false
            } else if let found = response.results.first {
                pick(found)
            }
        case let .failure(refused):
            websiteFailure = refused.message
        }
    }

    /// The business map's "Claim it" (contract §8): Find's own answer holding exactly that candidate
    /// (`GET /find?candidate=cat:<pantopus_id>`), chosen at once, so the wizard opens at "Is this you?".
    func open(candidateId: String) async {
        guard mode == .create, candidate == nil else { return }
        isSearching = true
        defer { isSearching = false }
        do {
            let response: BusinessFindResponse = try await api.request(BusinessMapEndpoints.findCandidate(candidateId))
            if let found = response.results.first(where: { $0.candidateId == candidateId }) ?? response.results.first {
                results = response.results
                pick(found)
            } else {
                searchFailure = "This business can\u{2019}t be claimed from the map. Search for it by name."
            }
        } catch {
            searchFailure = "Couldn\u{2019}t open this business. Search for it by name."
        }
    }

    func pick(_ candidate: BusinessFindCandidate) {
        guard !isWorking else { return }
        if proofFor != candidate.candidateId {
            resetProof()
            proofFor = candidate.candidateId
        }
        self.candidate = candidate
        preview = nil
        previewTask?.cancel()
        previewTask = nil
        refusal = nil
        move(to: .isThisYou)
    }

    /// Another result: nothing of the last one's proof carries over (its code, the way chosen, the page filled).
    private func resetProof() {
        proof = nil
        start = nil
        startedAt = nil
        triesLeft = nil
        code = ""
        domainEmail = ""
        phoneProofTried = nil
        otherWayChoice = nil
        result = nil
        page = ClaimPageDraft()
        parked = nil
    }

    // MARK: - K2 Is this you?

    /// Claim mode: the picked result's name doesn't read like the business's own, and the person hasn't said yet
    /// that it is this business. K2 asks first; "Not mine" goes back to the list.
    var asksIfSameBusiness: Bool {
        guard mode != .create, let candidate, let existingName, nameConfirmedFor != candidate.candidateId,
              !candidate.alreadyClaimed || candidate.claimedByThisBusiness
        else { return false }
        return !ClaimNames.readAlike(candidate.name, existingName)
    }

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
        guard await ensureBusiness(for: candidate), self.candidate?.candidateId == candidate.candidateId else { return }
        let offered = ClaimProof.offered(by: candidate)
        if goStraightToOtherWays {
            otherWayChoice = offered.first { !$0.isPhone }
            move(to: .otherWays)
            return
        }
        if candidate.isFromWebsite {
            // A website alone proves nothing, and the one way left, a document, can wait: on to the page it filled in.
            await skipForNow()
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

    /// Create mode makes the draft once per pick; claim mode already has the business. A draft made for another
    /// pick and never proved carries that pick's username, which can't change later: it is retired and a new one
    /// made for this pick. If it can't be retired, it is kept under this pick's name instead.
    private func ensureBusiness(for candidate: BusinessFindCandidate) async -> Bool {
        if let businessId {
            guard mode == .create, let draftFor, draftFor != candidate.candidateId else { return true }
            guard await retireDraft(businessId) else {
                await renameDraft(businessId, for: candidate)
                return true
            }
        }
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
            draftUsername = response.business.username ?? username
            createdLocationId = response.locationId
            draftFor = candidate.candidateId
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

    /// Closes an unproved draft (`DELETE /api/businesses/:id`); true when it's gone.
    private func retireDraft(_ id: String) async -> Bool {
        do {
            _ = try await api.request(BusinessesEndpoints.closeBusiness(businessId: id), as: BusinessMutationMessageResponse.self)
        } catch {
            logger.warning("claim draft retire failed", metadata: ["error": .string(String(describing: error))])
            return false
        }
        businessId = nil
        draftUsername = nil
        createdLocationId = nil
        draftFor = nil
        codesLimitedUntil = nil
        return true
    }

    /// The draft that couldn't be retired takes this pick's name and type (its username stays the first one's).
    private func renameDraft(_ id: String, for candidate: BusinessFindCandidate) async {
        var patch = UpdateBusinessRequest()
        patch.name = String(candidate.name.prefix(CreateBusinessFieldLimits.maxName))
        patch.businessType = candidate.startingBusinessType.rawValue
        if let what = candidate.whatTheyDo { patch.categories = [String(what.prefix(CreateBusinessFieldLimits.maxCategory))] }
        _ = try? await api.request(
            BusinessesEndpoints.updateBusiness(businessId: id, body: patch),
            as: BusinessMutationMessageResponse.self
        )
        draftFor = candidate.candidateId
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
        let before = ClaimProofInHand(proof: self.proof, start: start, startedAt: startedAt, triesLeft: triesLeft)
        let endpoint: Endpoint
        switch proof {
        case .registryPhone, .catalogPhone:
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
        self.proof = proof
        let answer = await send(endpoint, as: ClaimStartResponse.self)
        // The answer belongs to the result it was asked for; a pick can't change while this runs, but never mix them.
        guard self.candidate?.candidateId == candidate.candidateId else { return }
        switch answer {
        case let .success(answer):
            start = answer
            startedAt = Date()
            triesLeft = nil
            code = ""
            codesLimitedUntil = nil
            parked = nil
            if proof.isPhone { phoneProofTried = proof }
            move(to: .prove)
        case let .failure(refusal):
            refused(refusal, starting: proof, before: before)
        }
    }

    /// Puts back a way and its code as they were.
    private func restore(_ inHand: ClaimProofInHand) {
        proof = inHand.proof
        start = inHand.start
        startedAt = inHand.startedAt
        triesLeft = inHand.triesLeft
        code = ""
        parked = nil
    }

    /// A start that was refused. Asking again for the same way (Send it again, Call me instead) keeps the code
    /// already sent: it still works, a `too_many_codes` included.
    private func refused(
        _ refusal: ClaimRefusal,
        starting proof: ClaimProof,
        before: ClaimProofInHand
    ) {
        self.refusal = refusal
        if refusal.code == "too_many_codes" {
            codesLimitedUntil = Date().addingTimeInterval(TimeInterval(refusal.retryAfterS ?? 24 * 3600))
        }
        let isCodeScreen = proof.isPhone || proof == .domainEmail
        guard before.proof != proof else {
            // Said where it happened, `record_linked` (with Write to support) included: the code screen or the form.
            if isCodeScreen { move(to: .prove) }
            return
        }
        if before.start != nil || !isCodeScreen {
            // Another way's code is still live (or a postcard or website line didn't start): it stays, and the
            // refusal is said on the list of ways, where this one was asked for.
            restore(before)
        } else {
            // Nothing was sent yet: the refusal is said on this way's own code screen, with no code under it.
            start = nil
            startedAt = nil
            triesLeft = nil
            code = ""
            move(to: .prove)
        }
    }

    /// The prove step's primary: Confirm a code, send the email code, or check the website.
    private func provePrimary() async {
        guard let proof else { return }
        if candidate == nil, ["not_found", "code_expired", "too_many_tries"].contains(refusal?.code ?? "") {
            // A postcard code entered from K1, with no result in hand to send another: start again from the search.
            resetProof()
            pendingPostcard = nil
            refusal = nil
            move(to: .find)
            return
        }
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
        case "not_found" where start != nil:
            // The code request is gone on the server: a dead code, so a new one is asked for, never the same re-posted.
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
        if proof != .dnsTxt, !codeIsComplete || code == refusedCode { return }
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
            if refusal.code == "wrong_code" { refusedCode = code }
            if let left = refusal.triesLeft {
                triesLeft = left
            } else if refusal.code == "wrong_code" {
                triesLeft = max(0, (triesLeft ?? Self.maxCodeTries) - 1)
            } else if refusal.code == "too_many_tries" {
                triesLeft = 0
            }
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

    /// Seconds until another code may be asked for; 0 when it may be now. The wait after a send, or the one a
    /// `too_many_codes` refusal gave (`retry_after_s`), whichever ends later.
    func resendWait(now: Date = Date()) -> Int {
        var wait = 0
        if let startedAt, let after = start?.resendAfterS {
            let remaining = startedAt.addingTimeInterval(TimeInterval(after)).timeIntervalSince(now)
            wait = max(0, Int(remaining.rounded(.up)))
        }
        if let codesLimitedUntil {
            wait = max(wait, Int(codesLimitedUntil.timeIntervalSince(now).rounded(.up)))
        }
        return wait
    }

    /// When the current resend wait ends, or nil when another code may be asked for now (or not again today).
    func resendAvailableAt(now: Date = Date()) -> Date? {
        guard !outOfCodesToday(now: now) else { return nil }
        var target: Date?
        if let startedAt, let after = start?.resendAfterS {
            let ends = startedAt.addingTimeInterval(TimeInterval(after))
            if ends > now { target = ends }
        }
        if let codesLimitedUntil, codesLimitedUntil > now {
            target = target.map { max($0, codesLimitedUntil) } ?? codesLimitedUntil
        }
        return target
    }

    /// The prove step currently shows the "Send it again" row under the code boxes.
    var showsResendRow: Bool {
        step == .prove && start != nil && proof != .mailCode && proof != .dnsTxt
    }

    /// No more codes today: the last send used the day's third, or a refusal's wait runs past six hours.
    func outOfCodesToday(now: Date = Date()) -> Bool {
        if start?.sendsLeftToday == 0 { return true }
        guard let codesLimitedUntil else { return false }
        return codesLimitedUntil.timeIntervalSince(now) > 6 * 3600
    }

    /// "Call me instead" is offered while a call can still be sent today.
    var canCallInstead: Bool {
        activeProofIsPhone && start?.channel != "call" && !outOfCodesToday()
    }

    // MARK: - K6 Other ways

    func openOtherWays() {
        guard let candidate else { return }
        let offered = otherWays(for: candidate)
        // After the domain was refused (a chain's or a shared host's, or none on record), the listing's phone or the
        // postcard comes first, not the website again.
        let usable = refusal?.code == "no_domain_on_record" ? offered.filter { $0 != .domainEmail && $0 != .dnsTxt } : offered
        if otherWayChoice == nil || !usable.contains(otherWayChoice ?? .document) {
            otherWayChoice = usable.first ?? offered.first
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
            // A code already sent another way waits behind the email form until an email code goes out.
            if start != nil {
                parked = ClaimProofInHand(proof: proof, start: start, startedAt: startedAt, triesLeft: triesLeft)
            }
            proof = .domainEmail
            start = nil
            startedAt = nil
            triesLeft = nil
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
            existing = detail
            ClaimPagePrefill.keepExisting(&filled, detail: detail)
            filled.hasLocation = detail.profile?.primaryLocation != nil || !detail.locations.isEmpty
            let locationId = detail.profile?.primaryLocation?.id
                ?? detail.locations.first { $0.isPrimary == true }?.id
                ?? detail.locations.first?.id
            if let locationId,
               let saved: BusinessLocationHoursResponse = try? await api.request(
                   BusinessesEndpoints.locationHours(businessId: existingBusinessId, locationId: locationId)
               ) {
                ClaimPagePrefill.keepExistingHours(&filled, rows: saved.hours)
            }
        }
        page = filled
    }

    /// The source's value in a box, in place of what it holds ("Use … (Business listing)").
    func useOption(_ option: ClaimFieldOption, for field: ClaimTextField) {
        page.use(option, for: field)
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

    /// A closed day opens 9 to 5; an open day closes (its openings go).
    func toggleDayClosed(_ dayOfWeek: Int) {
        if page.hours.contains(where: { $0.dayOfWeek == dayOfWeek }) {
            page.hours.removeAll { $0.dayOfWeek == dayOfWeek }
        } else {
            page.hours.append(ClaimHoursRange(dayOfWeek: dayOfWeek, openTime: "09:00", closeTime: "17:00"))
            sortHours()
        }
        page.hoursFound = true
    }

    func setHours(_ rangeId: UUID, open: String, close: String) {
        guard let index = page.hours.firstIndex(where: { $0.id == rangeId }) else { return }
        page.hours[index].openTime = open
        page.hours[index].closeTime = close
        sortHours()
        page.hoursFound = true
    }

    /// A second opening on a day (lunch and dinner), 5 to 9 in the evening to start.
    func addOpening(_ dayOfWeek: Int) {
        guard page.hours.filter({ $0.dayOfWeek == dayOfWeek }).count < ClaimHours.maxRangesADay else { return }
        page.hours.append(ClaimHoursRange(dayOfWeek: dayOfWeek, openTime: "17:00", closeTime: "21:00"))
        sortHours()
        page.hoursFound = true
    }

    func removeOpening(_ rangeId: UUID) {
        page.hours.removeAll { $0.id == rangeId }
        page.hoursFound = true
    }

    private func sortHours() {
        page.hours.sort { ($0.dayOfWeek, $0.openTime) < ($1.dayOfWeek, $1.openTime) }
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
            if asksIfSameBusiness { return "Yes, it's this business" }
            if candidate.hasNoPhoneOnRecord, ClaimProof.offered(by: candidate).first?.isPhone != true {
                return "Prove it another way"
            }
            return "This is my business"
        case .prove:
            if proof == .domainEmail, start == nil { return "Send the code" }
            switch refusal?.code {
            case "could_not_send": return "Try again"
            case "code_expired", "too_many_tries", "not_found" where candidate == nil:
                return candidate == nil ? "Start again" : "Send a new code"
            case "not_found" where start != nil: return proof == .dnsTxt ? "Start again" : "Send a new code"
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
            case "not_found": return start != nil
            case "record_linked", "no_phone_on_record", "proof_unavailable": return false
            // `too_many_codes` stops new codes, not the one already sent: it can still be entered.
            default: break
            }
            if proof == .dnsTxt || proof == .mailCode && start == nil { return start != nil }
            // The refused code back in the boxes: sending it again would only use up a try.
            return start != nil && codeIsComplete && code != refusedCode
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
            return WizardSecondaryCTA(label: asksIfSameBusiness ? "Not mine" : "None of these", identifier: "businessClaim.notMine")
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
            // 403 and 404 bodies carry the sentence and the code (`wrong_code`, `not_found`): read them, don't drop them.
            let response = try await api.requestDataResponse(endpoint, includingForbidden: true, includingNotFound: true)
            let status = response.response.statusCode
            guard (200..<300).contains(status) else {
                return .failure(ClaimRefusal.from(status: status, body: response.data, fallback: Self.genericRefusal))
            }
            return try .success(JSONDecoder().decode(Answer.self, from: response.data))
        } catch {
            return .failure(Self.refusal(from: error, fallback: Self.genericRefusal))
        }
    }

    nonisolated static let maxCodeTries = 5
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
