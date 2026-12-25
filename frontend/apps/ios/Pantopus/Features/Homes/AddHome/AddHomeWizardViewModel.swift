//
//  AddHomeWizardViewModel.swift
//  Pantopus
//
//  Wizard view model. Drives the 4-step + success state machine, keeps
//  address entry bound to live search and canonical validation, and exposes
//  the small `WizardChrome` shape the shared `WizardShell` consumes.
//
//  Step 2 (Confirm) also owns the A12.2 Details block — the
//  `property-suggestions` lookup plus the eight editable property fields
//  — and step 3 (Role) owns the Setup block's access secrets, mirroring
//  RN's three-step `useHomeForm` (Location → Details → Setup).
//
// swiftlint:disable type_body_length file_length

import Foundation
import Observation

/// Tap intents the view raises on the wizard. Kept narrow so the model's
/// API surface is easy to reason about and unit-test.
public enum AddHomeIntent: Sendable {
    case primaryCTA
    case leading
    case selectRole(AddHomeRole)
    case togglePrimaryHome(Bool)
    case viewHome
    case backToHub
}

/// Outbound navigation events the view should react to.
public enum AddHomeOutboundEvent: Sendable, Equatable {
    /// Pop the wizard with no further navigation.
    case dismiss
    /// Pop the wizard and navigate to the newly-created home dashboard.
    case openHomes
    /// `check-address` matched an already-claimed home and the user
    /// picked the owner role — hand off to the ownership-claim wizard
    /// for that existing home instead of creating a duplicate row.
    /// Mirrors RN `useHomeForm.ts:461`.
    case openClaimOwnership(homeId: String)
    /// Residency claim submitted against an existing home — RN routes
    /// to the waiting room (`useHomeForm.ts:466`).
    case openWaitingRoom(homeId: String)
}

struct AddHomeGeocodedAddress: Equatable {
    let street: String
    let unit: String
    let city: String
    let state: String
    let zipCode: String
    let latitude: Double?
    let longitude: Double?
    let isMultiUnit: Bool
}

struct AddHomeZipMismatch: Equatable {
    let enteredZip: String
    let correctedZip: String
    let street: String
    let city: String
    let state: String
}

@Observable
@MainActor
final class AddHomeWizardViewModel: WizardModel {
    // MARK: - Public state

    /// Live form snapshot — mirrored into `@SceneStorage` so the wizard
    /// can be restored after process death.
    private(set) var form: AddHomeFormState

    /// Single search query used by the A12.1 step-1 typeahead.
    private(set) var homeSearchQuery: String = ""
    /// See `applyInitialSearchQuery()`; nil once applied.
    private var initialSearchQuery: String?
    /// The search `applyInitialSearchQuery()` ran: left untouched, it isn't progress to discard.
    private var prefilledSearchQuery: String?
    /// Candidate id selected from nearby results or autocomplete.
    private(set) var selectedHomeID: String?
    /// The address found last, with its point: picked, located, or chosen under the typed street.
    private(set) var foundAddress: NormalizedAddress?
    private(set) var searchResults: [GeoSuggestion] = []
    private(set) var isFindingAddress = false
    /// What is being found is the next suggestions, with the last ones still listed: nothing to say meanwhile.
    private var isListingMore = false
    var saysFindingAddress: Bool {
        isFindingAddress && !isListingMore
    }

    private(set) var addressSearchError: String?
    private(set) var canOpenLocationSettings = false
    private(set) var isManualEntry = false
    private(set) var validatedAddressId: String?
    private var addressRevision = 0
    private var addressTask: Task<Void, Never>?
    private var retired = false

    /// Result of `POST /api/homes/property-suggestions`, fetched right
    /// after `check-address` clears — the same order RN uses
    /// (`useHomeForm.ts:625-662`). Drives the Details block's public
    /// records card and pre-fills the editable fields.
    private(set) var propertySuggestions: PropertySuggestionsResponse?
    /// "Is this your layout?", answered on the form: goes with the new Home.
    var floorPlanAnswer: String?
    /// Link and confirm, with no county record: the address the county's page was opened for, and the one "Is this
    /// right?" was answered for. Going to the browser sends the wizard back to the address step, which retires the
    /// address check; these stay, so once the same address is checked again the question is still there.
    private var countyPageOpenedFor: String?
    private var countyCheckedFor: String?
    private var countyAddressKey: String {
        [form.address.street, form.address.unit, form.address.zipCode]
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() }
            .joined(separator: "|")
    }

    var countyPageOpened: Bool {
        get { countyPageOpenedFor == countyAddressKey }
        set { countyPageOpenedFor = newValue ? countyAddressKey : nil }
    }

    var countyChecked: Bool {
        get { countyCheckedFor == countyAddressKey }
        set { countyCheckedFor = newValue ? countyAddressKey : nil }
    }

    /// True once the suggestions lookup has finished (success or not), so
    /// the Details block can switch its headline from "Tell us about your
    /// home" to "Confirm property details" (RN `DetailsStep.tsx:57-70`).
    private(set) var propertyLookupComplete: Bool = false
    /// Copy under the public-records card. Mirrors RN's
    /// `propertyLookupMessage` (`useHomeForm.ts:641-647`).
    private(set) var propertyLookupMessage: String = ""
    /// True while the suggestions call is in flight.
    private(set) var isLoadingPropertySuggestions: Bool = false
    /// The county record is being looked up in the background (the server answered
    /// `attom_lookup: pending`): the step stays usable, the fields say "Looking up…",
    /// and the record fills what is still empty when it lands.
    private(set) var propertyLookupPending: Bool = false
    /// The record landed after the person left the details: the later steps say so,
    /// with a way back to check them.
    private(set) var lateDetailsAdded: Bool = false
    /// A home type the person picked is kept when the record lands later.
    private var homeTypeChosen = false
    private var propertyLookupTask: Task<Void, Never>?

    /// Result of `POST /api/homes/check-address`, populated when entering
    /// step 2.
    private(set) var addressCheck: CheckAddressResponse?
    /// Canonical address returned by address validation, used for the
    /// confirmation map and one-tap ZIP correction.
    private(set) var geocodedAddress: AddHomeGeocodedAddress?
    /// USPS couldn't confirm the unit or hasn't answered. The person can continue;
    /// mail proof still has to pass.
    private(set) var postalNotice: AddHomePostalNotice?
    /// USPS says this building needs a unit, and a home without one can say so.
    private(set) var offersNoUnitAttestation = false
    /// The units the address check found here, to pick from.
    private(set) var unitChoices: [String] = []
    private var noUnitAttested = false
    /// True while the check-address call is in flight.
    private(set) var isCheckingAddress: Bool = false

    /// True while the final `POST /api/homes` is in flight.
    private(set) var isSubmitting: Bool = false

    /// User-facing error message attached to the active step. Cleared on
    /// any successful step transition.
    private(set) var errorMessage: String?

    /// The address refusal behind `errorMessage`, when that is what it is.
    /// Lets the view offer the right next step instead of a bare retry.
    private(set) var addressVerificationError: AddressVerificationError?

    /// Set once the user reaches the success step, holds the new home's
    /// id so the "View home" CTA can route to the dashboard.
    private(set) var createdHomeId: String?
    /// The created entry is a residency request, not a Home the person can open yet.
    private(set) var createdResidency = false
    /// The new Home's street, for the verify sheet that opens after two steps (kept past `finishDraft`).
    private(set) var createdStreet = ""
    /// Started from the Place tab: finishing opens Your Place for the new Home.
    let completionOpensPlace: Bool

    // MARK: - Address suggestions (founder 2026-11-17: "everywhere … as users typing")

    /// Suggestions under "Street address" when the address is typed by hand. A rural route, military or Puerto
    /// Rico address still types in full: picking is never required.
    let manualStreetSuggestions: AddressSuggestions
    /// Nearby first: the person's own home's point, when they have one.
    private(set) var searchArea: (latitude: Double, longitude: Double)?

    // MARK: - Two steps (FASTVERIFY, `home_short_add`)

    /// Add Home in two steps: find and check the address, then how you live there. The server fills the Home's
    /// type, size and year built from the county record, and Wi-Fi and door codes stay in Home tools. Decided on
    /// the first step only, so a switch flipped mid-way never changes the steps under the person.
    private(set) var isShortAdd = false
    /// The apartment or unit typed on the two-step address screen, checked again before going on.
    var shortUnitInput = ""
    /// USPS confirmed the checked address as typed ("Confirmed with USPS").
    private(set) var uspsConfirmed = false

    // MARK: - Existing-home (address already claimed) branch

    /// `check-address` returned `HOME_FOUND_CLAIMED` — show the
    /// two-step confirm modal instead of advancing. Mirrors RN
    /// `useHomeForm.ts:611`.
    private(set) var showsClaimedModal: Bool = false
    /// Second page of that modal ("Confirm this is your address").
    var showsConfirmAddressSheet: Bool = false
    /// Once the user confirms, submit resolves against the existing
    /// home instead of `POST /api/homes`.
    private(set) var isClaimingExistingHome: Bool = false
    /// `home_id` returned by `check-address` for the matched home.
    private(set) var existingHomeId: String?
    private let requiredHomeId: String?

    /// Address label rendered in the confirm sheet — the server's
    /// `formatted_address` when present, else the typed fields.
    var claimedAddressLabel: String {
        if let address = addressCheck?.residencyAddress {
            return [address.line1, address.line2, address.city, address.state, address.postalCode, address.country]
                .filter { !$0.isEmpty }.joined(separator: ", ")
        }
        if let formatted = addressCheck?.formattedAddress?
            .trimmingCharacters(in: .whitespacesAndNewlines),
            !formatted.isEmpty {
            return formatted
        }
        return [
            form.address.street,
            form.address.unit,
            form.address.city,
            form.address.state,
            form.address.zipCode
        ]
        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        .filter { !$0.isEmpty }
        .joined(separator: ", ")
    }

    // MARK: - Setup step: networks & codes

    /// Access details join the immutable creation command in protected storage.
    /// Held off `form` so the secrets never reach `@SceneStorage`.
    private(set) var accessItems: [AddHomeAccessItem] = [AddHomeAccessItem()]
    /// Non-nil while the Wi-Fi QR scanner sheet is up; carries the row
    /// the scan will fill.
    var scannerTargetItemID: UUID?
    /// One-shot navigation events the host view consumes.
    var pendingEvent: AddHomeOutboundEvent?

    // MARK: - Private dependencies

    private let api: APIClient
    private let scope: HomeClaimSessionScope
    private let creation: HomeCreationCoordinator
    private var creationRevision = 0
    private var showsSavedCreation = false
    private var creationReadFailed = false
    private let locationProvider: any LocationProviding
    private let isOnlineProvider: @MainActor () -> Bool

    // MARK: - Init

    init(
        api: APIClient = .shared,
        initialState: AddHomeFormState = .empty,
        requiredHomeId: String? = nil,
        initialSearchQuery: String? = nil,
        identity: (() -> String?)? = nil,
        creationActorId: String? = nil,
        creationStore: (any PendingHomeCreationStoring)? = nil,
        creationRequestId: @escaping () -> String = { UUID().uuidString.lowercased() },
        locationProvider: any LocationProviding = DeviceLocationProvider.shared,
        // Defaults to the live NetworkMonitor in production. Tests inject
        // a closure returning a fixed value so the simulator's
        // NWPathMonitor (which can transiently report `.unsatisfied` on
        // CI runners with limited network) doesn't gate `submit()`.
        isOnlineProvider: @escaping @MainActor () -> Bool = { NetworkMonitor.shared.isOnline },
        completionOpensPlace: Bool = false
    ) {
        self.api = api
        manualStreetSuggestions = AddressSuggestions(api: api)
        self.completionOpensPlace = completionOpensPlace
        self.requiredHomeId = requiredHomeId?.lowercased()
        self.initialSearchQuery = initialSearchQuery?.trimmingCharacters(in: .whitespacesAndNewlines)
        let sessionScope = HomeClaimSessionScope(api: api, identity: identity)
        scope = sessionScope
        let actor: String = if let creationActorId {
            creationActorId
        } else if case let .signedIn(user) = (api.authProvider ?? AuthManager.shared).state {
            user.id
        } else {
            ""
        }
        creation = HomeCreationCoordinator(
            scope: HomeCreationScope(origin: api.apiBaseURL.absoluteString, actorId: actor),
            store: creationStore ?? PendingHomeCreationStore(),
            transport: APIHomeCreationTransport(api: api),
            requireCurrent: { try sessionScope.requireCurrent() },
            requestId: creationRequestId
        )
        self.locationProvider = locationProvider
        self.isOnlineProvider = isOnlineProvider
        form = initialState
        isManualEntry = initialState.address != AddHomeAddressFields()
        homeSearchQuery = initialState.address.street
    }

    /// The saved address "Set up a Home" came from: searched once on first appearance,
    /// unless a restored draft already filled the form. The person still picks the match.
    /// Reads `home_short_add` (the last answer first) while the person is still on the first step.
    func loadShortAdd() async {
        guard requiredHomeId == nil, currentStep == .address, !showsCreationRecovery else { return }
        if let cached = AddHomeShortSwitch.cached { isShortAdd = cached }
        let on = await AddHomeShortSwitch.load(api: api)
        guard currentStep == .address, isCurrent else { return }
        isShortAdd = on
    }

    /// The search area for address suggestions (the person's home, if any).
    func loadSearchArea() async {
        guard searchArea == nil, let point = await AddressSuggestions.anyHomePoint() else { return }
        searchArea = point
        manualStreetSuggestions.near = point
    }

    /// A suggestion picked under the typed street fills street, city, state and ZIP; the unit stays as typed.
    func chooseManualStreet(_ suggestion: GeoSuggestion) async {
        guard isCurrent, let address = await manualStreetSuggestions.choose(suggestion) else { return }
        let unit = form.address.unit
        invalidateAddress()
        form.address = AddHomeAddressFields(
            street: address.address ?? form.address.street,
            unit: unit,
            city: address.city ?? form.address.city,
            state: address.state ?? form.address.state,
            zipCode: address.zipcode ?? form.address.zipCode
        )
        foundAddress = address
        selectedHomeID = nil
        homeSearchQuery = form.address.street
        isManualEntry = true
    }

    func applyInitialSearchQuery() {
        guard let query = initialSearchQuery, !query.isEmpty else { return }
        initialSearchQuery = nil
        guard form == .empty, homeSearchQuery.isEmpty else { return }
        prefilledSearchQuery = query
        updateSearchQuery(query)
    }

    /// Replace the in-memory form state from scene storage on first
    /// appear. No-op once the wizard has progressed past the restore.
    func restore(from snapshot: AddHomeFormState) {
        guard form == .empty else { return }
        form = snapshot
        // A restored form has no validated canonical receipt. Recheck its address.
        form.step = AddHomeStep.address.rawValue
        isManualEntry = snapshot.address != AddHomeAddressFields()
        homeSearchQuery = snapshot.address.street
    }

    // MARK: - WizardModel

    var chrome: WizardChrome {
        if showsCreationRecovery {
            return WizardChrome(
                title: "Add Home",
                progressLabel: .hidden,
                progressFraction: nil,
                leading: .close,
                primaryCTALabel: creationPrimaryLabel,
                primaryCTAEnabled: isCurrent && !isSubmitting && !creation.isBusy,
                isSubmitting: isSubmitting || creation.isBusy,
                dirty: false,
                showsProgressBar: false
            )
        }
        let step = currentStep
        return WizardChrome(
            title: title(for: step),
            progressLabel: progressLabel(for: step),
            progressFraction: progressFraction(for: step),
            leading: leadingControl(for: step),
            primaryCTALabel: primaryCTALabel(for: step),
            primaryCTAEnabled: isCurrent && !isFindingAddress && primaryEnabled(for: step)
                && !isSubmitting
                && !isCheckingAddress
                && !isLoadingPropertySuggestions,
            secondaryCTA: secondaryCTA(for: step),
            isSubmitting: isSubmitting || isCheckingAddress || isLoadingPropertySuggestions,
            dirty: dirtyForCloseConfirm,
            showsProgressBar: step != .success
        )
    }

    func leadingTapped() {
        if showsCreationRecovery { suspendCreation()
            pendingEvent = .dismiss
            return
        }
        switch leadingControl(for: currentStep) {
        case .back: goBack()
        case .close: pendingEvent = .dismiss
        }
    }

    func discardConfirmed() {
        finishDraft()
        pendingEvent = .dismiss
    }

    func primaryTapped() {
        if showsCreationRecovery { Task { await creationPrimaryTapped() }
            return
        }
        Task { await advance() }
    }

    #if DEBUG
    func advanceForTesting() async {
        if showsCreationRecovery { await creationPrimaryTapped() } else { await advance() }
    }
    #endif

    func secondaryTapped() {
        // Success step's "Done" — no other step uses the secondary.
        if currentStep == .success { pendingEvent = .dismiss }
    }

    // MARK: - Actual address entry

    var isCurrent: Bool {
        !retired && scope.isCurrent
    }

    private var retainsDraft = true
    var draftIdentityHash: String? {
        isCurrent && retainsDraft ? scope.storageIdentityHash : nil
    }

    func finishDraft() {
        suspendCreation()
        retainsDraft = false
        invalidateAddress()
        form = .empty
        accessItems = []
    }

    var nearbyHomes: [AddHomeAddressCandidate] {
        []
    }

    var autocompleteResults: [AddHomeAddressCandidate] {
        []
    }

    var showsAutocomplete: Bool {
        !searchResults.isEmpty && !isManualEntry
    }

    func retireSession() {
        suspendCreation()
        retired = true
        invalidateAddress()
        form = .empty
        homeSearchQuery = ""
        searchResults = []
        accessItems = []
        pendingEvent = nil
        createdHomeId = nil
        errorMessage = "Your session changed. Reopen Add Home to continue."
    }

    func suspendAddressEntry() {
        guard !isSubmitting, currentStep != .success else { return }
        invalidateAddress()
        searchResults = []
        form.step = AddHomeStep.address.rawValue
    }

    private func invalidateAddress() {
        addressRevision += 1
        addressTask?.cancel()
        addressTask = nil
        validatedAddressId = nil
        addressCheck = nil
        geocodedAddress = nil
        postalNotice = nil
        uspsConfirmed = false
        offersNoUnitAttestation = false
        unitChoices = []
        noUnitAttested = false
        existingHomeId = nil
        isClaimingExistingHome = false
        showsClaimedModal = false
        showsConfirmAddressSheet = false
        isCheckingAddress = false
        isFindingAddress = false
        isListingMore = false
        propertySuggestions = nil
        floorPlanAnswer = nil
        propertyLookupComplete = false
        isLoadingPropertySuggestions = false
        propertyLookupPending = false
        lateDetailsAdded = false
        homeTypeChosen = false
        propertyLookupTask?.cancel()
        propertyLookupTask = nil
        addressSearchError = nil
        canOpenLocationSettings = false
        errorMessage = nil
    }

    private func addressIsCurrent(_ revision: Int) -> Bool {
        isCurrent && addressRevision == revision && !Task.isCancelled
    }

    func updateSearchQuery(_ query: String) {
        invalidateAddress()
        homeSearchQuery = query
        selectedHomeID = nil
        form.address = .init()
        isManualEntry = false
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.count >= 3, isCurrent else {
            searchResults = []
            return
        }
        let revision = addressRevision
        isFindingAddress = true
        isListingMore = !searchResults.isEmpty
        addressTask = Task {
            defer { if addressRevision == revision { isFindingAddress = false } }
            do {
                try await Task.sleep(for: .milliseconds(300))
                try scope.requireCurrent()
                let response: GeoAutocompleteResponse = try await api.request(
                    GeoEndpoints.autocomplete(query: text, near: searchArea ?? AddressSuggestions.knownPoint, streetOnly: true)
                )
                guard addressIsCurrent(revision) else { return }
                guard response.suggestions.allSatisfy({ !$0.suggestionId.isEmpty && !$0.label.isEmpty }),
                      Set(response.suggestions.map(\.suggestionId)).count == response.suggestions.count else {
                    throw APIError.invalidResponse
                }
                searchResults = response.suggestions
                if searchResults.isEmpty { addressSearchError = "No matching addresses. Enter your address manually." }
            } catch is CancellationError {
                return
            } catch {
                guard addressIsCurrent(revision) else { return }
                searchResults = []
                addressSearchError = SearchFailure.words(
                    for: error,
                    or: "Address search is unavailable. Try again or enter your address manually."
                )
            }
        }
    }

    /// Return: the suggestion the words name, as on a tap on it.
    func pickNamedResult() {
        if let named = searchResults.first(where: { $0.isNamed(by: homeSearchQuery) }) { selectSearchResult(named) }
    }

    func retryAddressSearch() {
        updateSearchQuery(homeSearchQuery)
    }

    func clearSearchQuery() {
        updateSearchQuery("")
    }

    func selectSearchResult(_ suggestion: GeoSuggestion) {
        guard searchResults.contains(where: { $0.suggestionId == suggestion.suggestionId }), isCurrent else { return }
        invalidateAddress()
        let revision = addressRevision
        isFindingAddress = true
        addressTask = Task {
            defer { if addressRevision == revision { isFindingAddress = false } }
            do {
                try scope.requireCurrent()
                let response: GeoResolveResponse = try await api.request(GeoEndpoints.resolve(suggestionId: suggestion.suggestionId))
                guard addressIsCurrent(revision) else { return }
                try applyResolvedAddress(response.normalized)
                selectedHomeID = suggestion.suggestionId
                continueShortAfterPick()
            } catch {
                guard addressIsCurrent(revision) else { return }
                addressSearchError = "Could not load that address. Try again or enter it manually."
            }
        }
    }

    func useCurrentLocation() {
        guard isCurrent else { return }
        invalidateAddress()
        let revision = addressRevision
        isFindingAddress = true
        addressTask = Task {
            defer { if addressRevision == revision { isFindingAddress = false } }
            do {
                try scope.requireCurrent()
                guard let coordinate = await locationProvider.requestCurrent(timeoutSeconds: 5),
                      addressIsCurrent(revision) else {
                    if addressIsCurrent(revision) {
                        addressSearchError = "Location is unavailable. Check location access in Settings or enter your address manually."
                        canOpenLocationSettings = true
                    }
                    return
                }
                let response: GeoReverseResponse = try await api.request(
                    GeoEndpoints.reverse(latitude: coordinate.latitude, longitude: coordinate.longitude)
                )
                guard addressIsCurrent(revision) else { return }
                try applyResolvedAddress(response.normalized)
                continueShortAfterPick()
            } catch {
                guard addressIsCurrent(revision) else { return }
                addressSearchError = "Could not find your address here. Try again or enter it manually."
            }
        }
    }

    /// Two steps: a picked address goes straight to its check, on the same "1 of 2" screen. Outside the address
    /// task, which the check cancels when it starts.
    private func continueShortAfterPick() {
        guard isShortAdd, currentStep == .address else { return }
        Task { @MainActor [weak self] in await self?.advance() }
    }

    private func applyResolvedAddress(_ address: NormalizedAddress) throws {
        let fields = AddHomeAddressFields(
            street: address.address ?? "",
            city: address.city ?? "",
            state: address.state ?? "",
            zipCode: address.zipcode ?? ""
        )
        guard fields.isComplete else { throw APIError.invalidResponse }
        form.address = fields
        foundAddress = address
        homeSearchQuery = fields.street
        searchResults = []
        isManualEntry = true
    }

    func selectAddressCandidate(_ candidate: AddHomeAddressCandidate) {
        invalidateAddress()
        selectedHomeID = candidate.id
        homeSearchQuery = candidate.line1
        form.address = candidate.addressFields
        isManualEntry = true
    }

    func addManuallyTapped() {
        invalidateAddress()
        selectedHomeID = nil
        searchResults = []
        isManualEntry = true
    }

    func update(_ field: AddressField, to value: String) {
        invalidateAddress()
        switch field {
        case .street:
            form.address.street = value
            manualStreetSuggestions.textChanged(value)
        case .unit: form.address.unit = value
        case .city: form.address.city = value
        case .state: form.address.state = value
        case .zip: form.address.zipCode = value
        }
        selectedHomeID = nil
        homeSearchQuery = form.address.street
        isManualEntry = true
    }

    var zipMismatch: AddHomeZipMismatch? {
        guard let geocodedAddress else { return nil }
        let entered = normalizedAddHomeZip(form.address.zipCode)
        let corrected = normalizedAddHomeZip(geocodedAddress.zipCode)
        guard !entered.isEmpty, !corrected.isEmpty, entered != corrected else { return nil }
        return AddHomeZipMismatch(
            enteredZip: form.address.zipCode,
            correctedZip: geocodedAddress.zipCode,
            street: geocodedAddress.street,
            city: geocodedAddress.city,
            state: geocodedAddress.state
        )
    }

    var isGeocodeResolved: Bool {
        geocodedAddress != nil && zipMismatch == nil
    }

    func applyGeocodedZip() {
        guard let correctedZip = zipMismatch?.correctedZip else { return }
        form.address.zipCode = correctedZip
    }

    // MARK: - Field updates (step 2/3)

    func setPrimaryHome(_ isPrimary: Bool) {
        form.isPrimary = isPrimary
    }

    func selectRole(_ role: AddHomeRole) {
        form.role = role
    }

    // MARK: - Details step (RN `DetailsStep.tsx`)

    func updateNickname(_ value: String) {
        form.details.nickname = value
    }

    func selectHomeType(_ value: AddHomeHomeType) {
        homeTypeChosen = true
        form.details.homeType = value
    }

    /// "Review" on the later steps' added-details line: back to the details to check them.
    func reviewAddedDetails() {
        guard currentStep.rawValue > AddHomeStep.confirm.rawValue else { return }
        transition(to: .confirm)
    }

    func updateBedrooms(_ value: String) {
        form.details.bedrooms = digitsOnly(value)
    }

    func updateBathrooms(_ value: String) {
        form.details.bathrooms = decimalOnly(value)
    }

    func updateSqFt(_ value: String) {
        form.details.sqFt = digitsOnly(value)
    }

    func updateLotSqFt(_ value: String) {
        form.details.lotSqFt = digitsOnly(value)
    }

    func updateYearBuilt(_ value: String) {
        form.details.yearBuilt = digitsOnly(value)
    }

    func updateDescription(_ value: String) {
        form.details.description = value
    }

    func updateJustMoved(_ value: Bool) {
        form.details.justMoved = value
    }

    /// Today as the server's YYYY-MM-DD, in the device's own day.
    private static func isoToday(_ now: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: now)
    }

    private func digitsOnly(_ value: String) -> String {
        value.filter(\.isNumber)
    }

    /// Keeps digits plus a single decimal separator — bathrooms accept
    /// halves (`backend/routes/home.js:95`).
    private func decimalOnly(_ value: String) -> String {
        var seenSeparator = false
        var out = ""
        for character in value {
            if character.isNumber {
                out.append(character)
            } else if character == ".", !seenSeparator {
                seenSeparator = true
                out.append(character)
            }
        }
        return out
    }

    // MARK: - Setup step (RN `SetupStep.tsx`)

    func addAccessItem() {
        guard accessItems.count < 20 else {
            errorMessage = "You can include up to 20 access details. Remove an entry before adding another."
            return
        }
        accessItems.append(AddHomeAccessItem())
    }

    func removeAccessItem(_ id: UUID) {
        // RN only offers the trash affordance while more than one row
        // exists (`SetupStep.tsx:106`); keep the invariant here too.
        guard accessItems.count > 1 else { return }
        accessItems.removeAll { $0.id == id }
    }

    func updateAccessType(_ id: UUID, to type: AddHomeAccessType) {
        guard let index = accessItems.firstIndex(where: { $0.id == id }) else { return }
        accessItems[index].accessType = type
        // Picking a type fills an empty label with that type's default —
        // RN `SetupStep.tsx:82-90`.
        if accessItems[index].label.trimmingCharacters(in: .whitespaces).isEmpty {
            accessItems[index].label = type.defaultLabel
            accessItems[index].labelError = nil
        }
    }

    func updateAccessLabel(_ id: UUID, to value: String) {
        guard let index = accessItems.firstIndex(where: { $0.id == id }) else { return }
        accessItems[index].label = value
        accessItems[index].labelError = nil
    }

    func updateAccessSecret(_ id: UUID, to value: String) {
        guard let index = accessItems.firstIndex(where: { $0.id == id }) else { return }
        accessItems[index].secretValue = value
        accessItems[index].valueError = nil
    }

    func toggleAccessSecretRevealed(_ id: UUID) {
        guard let index = accessItems.firstIndex(where: { $0.id == id }) else { return }
        accessItems[index].isRevealed.toggle()
    }

    /// Open the camera QR scanner for `id` (Wi-Fi rows only).
    func openWifiQRScanner(for id: UUID) {
        scannerTargetItemID = id
    }

    func closeWifiQRScanner() {
        scannerTargetItemID = nil
    }

    /// Apply a scanned `WIFI:` payload to the targeted row. Returns false
    /// when the payload isn't a Wi-Fi QR so the sheet can show RN's
    /// "Invalid QR code" copy (`useHomeForm.ts:221`).
    @discardableResult
    func applyScannedWifi(_ raw: String) -> Bool {
        guard let targetID = scannerTargetItemID,
              let parsed = parseWifiQRPayload(raw),
              let index = accessItems.firstIndex(where: { $0.id == targetID })
        else { return false }
        accessItems[index].accessType = .wifi
        if accessItems[index].label.trimmingCharacters(in: .whitespaces).isEmpty {
            accessItems[index].label = parsed.ssid
        }
        if !parsed.password.isEmpty {
            accessItems[index].secretValue = parsed.password
        }
        accessItems[index].labelError = nil
        accessItems[index].valueError = nil
        scannerTargetItemID = nil
        return true
    }

    /// Validate optional setup before review or reserving an immutable command.
    @discardableResult
    func validateAccessItems() -> Bool {
        var isValid = true
        for index in accessItems.indices {
            let label = accessItems[index].label.trimmingCharacters(in: .whitespacesAndNewlines)
            let secret = accessItems[index].secretValue.trimmingCharacters(in: .whitespacesAndNewlines)
            accessItems[index].labelError = nil
            accessItems[index].valueError = nil
            if label.isEmpty && !secret.isEmpty {
                accessItems[index].labelError = "Label is required when a value is entered."
            } else if label.utf16.count > 200 {
                accessItems[index].labelError = "Use a label of 200 characters or fewer."
            }
            if secret.isEmpty && !label.isEmpty {
                accessItems[index].valueError = "Password/code is required when label is entered."
            } else if secret.utf16.count > 2048 {
                accessItems[index].valueError = "Use a password or code of 2,048 characters or fewer."
            }
            if accessItems[index].labelError != nil || accessItems[index].valueError != nil { isValid = false }
        }
        if !isValid { errorMessage = "Please fix the highlighted access details." }
        return isValid
    }

    /// Networks & codes are hidden when joining an existing home — RN
    /// gates the whole block on `!isClaimingExistingHome`
    /// (`SetupStep.tsx:66`).
    var showsAccessSetup: Bool {
        !isClaimingExistingHome
    }

    /// User-tapped on the "Try again" CTA after a check-address error.
    func retryCheckAddress() {
        Task { await runCheckAddress() }
    }

    // MARK: - State transitions

    var currentStep: AddHomeStep {
        AddHomeStep(rawValue: form.step) ?? .address
    }

    private func advance() async {
        guard isCurrent, !isSubmitting, !isFindingAddress, primaryEnabled(for: currentStep) else { return }
        switch currentStep {
        case .address:
            // Move to confirm and kick off check-address.
            transition(to: .confirm)
            await runCheckAddress()
        case .confirm:
            guard !isCheckingAddress, zipMismatch == nil, !showsClaimedModal else { return }
            if isShortAdd, await recheckShortUnit() { return }
            guard let address = geocodedAddress, validatedAddressId != nil else { return }
            form.address = .init(
                street: address.street,
                unit: address.unit,
                city: address.city,
                state: address.state,
                zipCode: address.zipCode
            )
            transition(to: .role)
        case .role:
            // Two steps: "Add home" saves at once; there's no review step and no codes to check.
            if isShortAdd {
                await submit()
                return
            }
            guard isClaimingExistingHome || validateAccessItems() else { return }
            transition(to: .review)
        case .review:
            await submit()
        case .success:
            if createdHomeId != nil { pendingEvent = .openHomes }
        }
    }

    private func goBack() {
        guard let previous = AddHomeStep(rawValue: form.step - 1) else { return }
        transition(to: previous)
    }

    private func transition(to step: AddHomeStep) {
        if step == .address { invalidateAddress() }
        form.step = step.rawValue
        errorMessage = nil
        // Back on the details, the added details are in front of the person.
        if step.rawValue <= AddHomeStep.confirm.rawValue { lateDetailsAdded = false }
        if let stepNumber = step.stepNumber {
            Analytics.track(
                .screenAddHomeWizardStepViewed(
                    stepNumber: stepNumber,
                    stepName: String(describing: step)
                )
            )
        }
    }

    /// Two steps: a unit typed after the check is checked too. True while that check holds the person here.
    private func recheckShortUnit() async -> Bool {
        let typed = shortUnitInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard typed != form.address.unit.trimmingCharacters(in: .whitespacesAndNewlines) else { return false }
        form.address.unit = typed
        await runCheckAddress()
        return errorMessage != nil || validatedAddressId == nil || showsClaimedModal || zipMismatch != nil
    }

    // MARK: - API calls

    /// "My home doesn't have a unit number": the base address goes through, and
    /// mail proof still has to pass.
    func attestNoUnit() {
        Task { await runCheckAddress(attestingNoUnit: true) }
    }

    func chooseUnit(_ unit: String) {
        form.address.unit = unit
        Task { await runCheckAddress() }
    }

    private func runCheckAddress(attestingNoUnit: Bool = false) async {
        guard isCurrent, form.address.isComplete, !isCheckingAddress else { return }
        invalidateAddress()
        noUnitAttested = attestingNoUnit
        let revision = addressRevision
        let fields = form.address
        isCheckingAddress = true
        defer { if addressRevision == revision { isCheckingAddress = false } }
        do {
            try scope.requireCurrent()
            let validation: HomeAddressValidationResponse = try await api.request(HomesEndpoints.validateAddress(
                HomeAddressValidationRequest(
                    line1: fields.street,
                    line2: fields.unit.isEmpty ? nil : fields.unit,
                    city: fields.city,
                    state: fields.state.uppercased(),
                    zip: fields.zipCode
                )
            ))
            guard addressIsCurrent(revision) else { return }
            let status = validation.verdict.status
            guard Self.continuingStatuses.contains(status) || (status == "MISSING_UNIT" && attestingNoUnit) else {
                errorMessage = Self.addressValidationMessage(status, reasons: validation.verdict.reasons ?? [])
                offersNoUnitAttestation = status == "MISSING_UNIT"
                unitChoices = validation.verdict.unitChoices ?? []
                return
            }
            guard let addressId = validation.addressId, UUID(uuidString: addressId) != nil,
                  let address = validation.verdict.normalized, address.isValid else { throw APIError.invalidResponse }
            let response: CheckAddressResponse = try await api.request(HomesEndpoints.checkAddress(
                CheckAddressRequest(
                    addressId: addressId,
                    address: address.line1,
                    unitNumber: address.line2,
                    city: address.city,
                    state: address.state,
                    zipCode: address.zip
                )
            ))
            guard addressIsCurrent(revision) else { return }
            try Self.validateLookup(response, verdictStatus: validation.verdict.status)
            // An "Invite only" Home isn't named to people outside it.
            if response.isPrivateHome {
                errorMessage = Self.privateHomeMessage
                return
            }
            guard matchesRequiredHome(response.homeId) else {
                rejectDifferentHome()
                return
            }
            postalNotice = AddHomePostalNotice(status: status, unit: address.line2 ?? fields.unit)
            uspsConfirmed = status == "OK"
            await applyAddressCheck(response, address: address, addressId: addressId)
        } catch {
            guard addressIsCurrent(revision) else { return }
            validatedAddressId = nil
            geocodedAddress = nil
            // A refused address (a PO box, a missing field) or a rate limit says
            // why in the server's words; other failures may be temporary.
            if let apiError = error as? APIError, case let .clientError(status, body) = apiError,
               [400, 422, 429].contains(status), let reason = APIError.friendlyClientMessage(body) {
                errorMessage = reason
            } else {
                errorMessage = "Could not check this address. Try again."
            }
        }
    }

    /// The checked address becomes the wizard's; an existing claimed or
    /// unclaimed Home switches the flow, and otherwise property suggestions load.
    private func applyAddressCheck(
        _ response: CheckAddressResponse,
        address: HomeAddressValidationResponse.Address,
        addressId: String
    ) async {
        addressCheck = response
        validatedAddressId = addressId
        geocodedAddress = AddHomeGeocodedAddress(
            street: response.residencyAddress?.line1 ?? address.line1,
            unit: response.residencyAddress?.line2 ?? address.line2 ?? "",
            city: response.residencyAddress?.city ?? address.city,
            state: response.residencyAddress?.state ?? address.state,
            zipCode: response.residencyAddress?.postalCode ?? address.zip,
            latitude: address.lat,
            longitude: address.lng,
            isMultiUnit: response.isMultiUnit
        )
        existingHomeId = response.homeId
        shortUnitInput = geocodedAddress?.unit ?? ""
        if response.isAlreadyClaimed {
            showsClaimedModal = true
        } else if response.isFoundUnclaimed {
            isClaimingExistingHome = true
        }
        // Two steps: the server fills the details from the county record after the Home is made.
        if !showsClaimedModal, !isClaimingExistingHome, !isShortAdd { await loadPropertySuggestions() }
    }

    static let privateHomeMessage =
        "This address has a private Home on Pantopus. Ask someone in that household to send you an invitation."

    private static func validateLookup(_ response: CheckAddressResponse, verdictStatus: String) throws {
        let unnamed = [CheckAddressResponse.statusNotFound, CheckAddressResponse.statusFoundPrivate]
        guard let status = response.status,
              [
                  CheckAddressResponse.statusNotFound,
                  CheckAddressResponse.statusFoundClaimed,
                  CheckAddressResponse.statusFoundUnclaimed,
                  CheckAddressResponse.statusFoundPrivate
              ].contains(status),
              unnamed.contains(status) ? response.homeId == nil : UUID(uuidString: response.homeId ?? "") != nil
        else { throw APIError.invalidResponse }
        // A validation conflict must never turn into a create-a-new-Home offer.
        guard verdictStatus != "CONFLICT" || response.homeId != nil || response.isPrivateHome else {
            throw APIError.invalidResponse
        }
        guard response.homeId == nil || response.residencyAddress?.isValid == true else { throw APIError.invalidResponse }
    }

    private static let continuingStatuses: Set<String> = ["OK", "MIXED_USE", "CONFLICT", "UNIT_NOT_CONFIRMED", "POSTAL_PENDING"]

    private static func addressValidationMessage(_ status: String, reasons: [String]) -> String {
        switch status {
        case "MISSING_UNIT" where reasons.contains("USPS_UNIT_REQUIRED"):
            "This building needs a unit number. Which one is yours? Edit the address to add it."
        case "MISSING_UNIT": "Enter your unit or apartment number, then check this address again."
        case "MISSING_STREET_NUMBER", "UNVERIFIED_STREET_NUMBER": "Check the street number and try again."
        case "PO_BOX": "Enter a street address. A PO Box cannot be used as a Home."
        case "BUSINESS": "This appears to be a business address. Check your residential address."
        case "MULTIPLE_MATCHES": "More than one address matched. Enter the complete street and unit."
        case "UNDELIVERABLE", "LOW_CONFIDENCE": "We could not verify this address. Check the details and try again."
        default: "We can't check addresses right now. This is on our side, not your address. Please try again later."
        }
    }

    /// `POST /api/homes/property-suggestions` — route
    /// `backend/routes/home.js:587`. Fills the Details block from public
    /// records (county record → heuristics → optional LLM). The server answers at
    /// once (`lookup: "background"`); a county record it doesn't have yet is
    /// looked up meanwhile and fills what is still empty when
    /// `finishPropertyLookup` gets it, so the step never waits for the record. A
    /// failure is never fatal: the fields stay editable and the card says the
    /// lookup was unavailable, exactly as RN does (`useHomeForm.ts:657-662`).
    func loadPropertySuggestions() async {
        guard isCurrent, let validatedAddressId else { return }
        let revision = addressRevision
        isLoadingPropertySuggestions = true
        propertyLookupPending = false
        lateDetailsAdded = false
        propertyLookupTask?.cancel()
        propertyLookupTask = nil
        defer { if addressRevision == revision { isLoadingPropertySuggestions = false } }
        let source = geocodedAddress
        let request = PropertySuggestionsRequest(
            address: source?.street ?? form.address.street,
            unitNumber: (source?.unit ?? form.address.unit).isEmpty
                ? nil
                : (source?.unit ?? form.address.unit),
            city: source?.city ?? form.address.city,
            state: (source?.state ?? form.address.state).uppercased(),
            zipCode: source?.zipCode ?? form.address.zipCode,
            addressId: validatedAddressId,
            classification: nil
        )
        do {
            let response: PropertySuggestionsResponse = try await api.request(
                HomesEndpoints.propertySuggestions(request, lookup: Self.lookupBackground)
            )
            guard addressIsCurrent(revision) else { return }
            apply(suggestions: response.suggestions)
            if response.lookupState == Self.lookupPending {
                propertyLookupPending = true
                // Asked again, less and less often, while the record's storage can't be read: the
                // fields fill in by themselves once it answers. Nothing holds the model between asks.
                propertyLookupTask = Task { [weak self] in
                    let until = ContinuousClock.now + Self.lookupRetryFor
                    var gap = Self.lookupRetryFirst
                    while await self?.followUpPropertyLookup(request, revision: revision) == true,
                          ContinuousClock.now + gap <= until {
                        try? await Task.sleep(for: gap)
                        gap = min(gap * 2, Self.lookupRetryMost)
                    }
                }
            } else {
                propertySuggestions = response
                propertyLookupComplete = true
                propertyLookupMessage = Self.lookupMessage(for: response)
            }
        } catch {
            guard addressIsCurrent(revision) else { return }
            propertySuggestions = nil
            propertyLookupComplete = true
            propertyLookupMessage = Self.recordsUnavailableMessage
        }
    }

    /// A follow-up while the county record is looked up (`lookup: "check"`):
    /// the server answers when the lookup ends, or after a few seconds says
    /// it's still looking (the record's storage can't be read). The record
    /// fills only what is still empty, wherever the person is in the wizard.
    /// True when it's worth asking again.
    private func followUpPropertyLookup(_ request: PropertySuggestionsRequest, revision: Int) async -> Bool {
        guard addressIsCurrent(revision), createdHomeId == nil else { return false }
        let response: PropertySuggestionsResponse
        do {
            response = try await api.request(HomesEndpoints.propertySuggestions(request, lookup: Self.lookupCheck))
        } catch {
            guard addressIsCurrent(revision) else { return false }
            showRecordsUnavailable(nil)
            // A refusal stays one; a dropped connection or the server's own trouble may pass.
            return (error as? APIError)?.isTransient ?? false
        }
        guard addressIsCurrent(revision) else { return false }
        if response.lookupState == Self.lookupPending {
            showRecordsUnavailable(response)
            return true
        }
        let before = form.details
        apply(suggestions: response.suggestions)
        propertyLookupPending = false
        propertySuggestions = response
        propertyLookupComplete = true
        propertyLookupMessage = [Self.lookupFound, Self.lookupNone].contains(response.lookupState ?? "")
            ? Self.lookupMessage(for: response)
            : response.lookupMessage ?? Self.recordsUnavailableMessage
        if currentStep.rawValue > AddHomeStep.confirm.rawValue, form.details != before { lateDetailsAdded = true }
        return false
    }

    private func showRecordsUnavailable(_ response: PropertySuggestionsResponse?) {
        propertyLookupPending = false
        propertySuggestions = response
        propertyLookupComplete = true
        propertyLookupMessage = Self.recordsUnavailableMessage
    }

    /// While the county record can't be read yet, Add Home asks again after 2 s, then twice as long
    /// each time up to 15 s, for half an hour. Each ask waits up to 8 s on the server.
    private static let lookupRetryFirst: Duration = .seconds(2)
    private static let lookupRetryMost: Duration = .seconds(15)
    private static let lookupRetryFor: Duration = .seconds(30 * 60)
    private static let lookupBackground = "background"
    private static let lookupCheck = "check"
    private static let lookupPending = "pending"
    private static let lookupFound = "found"
    private static let lookupNone = "none"
    private static let recordsUnavailableMessage =
        "Public property records are unavailable right now. Confirm the details below."

    /// The server's words, or the same words from an older server's answer.
    private static func lookupMessage(for response: PropertySuggestionsResponse) -> String {
        if let message = response.lookupMessage { return message }
        if response.hasPublicRecord {
            return response.isBuildingOnly
                ? "We found the building. Your unit's details weren't in the county record."
                : "Public property records found. Review them before continuing."
        }
        if !(response.tiersUsed ?? []).isEmpty {
            return "We couldn't find public records for this address, so we filled in what we "
                + "could from address hints. You can change them anytime."
        }
        return "We couldn't find public records for this address. Tell us the basics; you can change them anytime."
    }

    /// Prefill only — never overwrite something the user already typed (or a home type they picked).
    private func apply(suggestions: PropertySuggestionsFields?) {
        guard let suggestions else { return }
        if !homeTypeChosen, let homeType = AddHomeHomeType.from(canonical: suggestions.homeType) {
            form.details.homeType = homeType
        }
        if let bedrooms = suggestions.bedrooms, form.details.bedrooms.isEmpty {
            form.details.bedrooms = String(bedrooms)
        }
        if let bathrooms = suggestions.bathrooms, form.details.bathrooms.isEmpty {
            form.details.bathrooms = Self.trimTrailingZero(bathrooms)
        }
        if let sqFt = suggestions.sqFt, form.details.sqFt.isEmpty {
            form.details.sqFt = String(sqFt)
        }
        if let lotSqFt = suggestions.lotSqFt, form.details.lotSqFt.isEmpty {
            form.details.lotSqFt = String(lotSqFt)
        }
        if let yearBuilt = suggestions.yearBuilt, form.details.yearBuilt.isEmpty {
            form.details.yearBuilt = String(yearBuilt)
        }
        if let description = suggestions.description,
           !description.isEmpty,
           form.details.description.isEmpty {
            form.details.description = description
        }
    }

    /// "2.0" → "2", "2.5" → "2.5".
    static func trimTrailingZero(_ value: Double) -> String {
        value == value.rounded()
            ? String(Int(value))
            : String(value)
    }

    // MARK: - Address-already-claimed modal

    /// "Change address" / "Edit" — close the modal and return to the
    /// address step so the user can correct their input.
    func dismissClaimedModal() {
        showsClaimedModal = false
        showsConfirmAddressSheet = false
        isClaimingExistingHome = false
        existingHomeId = nil
        transition(to: .address)
    }

    /// "This address is correct" → show the confirm page of the modal.
    func showConfirmAddressStep() {
        guard isCurrent, validatedAddressId != nil, existingHomeId != nil else { return }
        showsConfirmAddressSheet = true
    }

    /// "Confirm address" — commit to joining the existing home. RN skips
    /// the details step and lands on role selection
    /// (`useHomeForm.ts:700-705`).
    func confirmClaimedAddress() {
        guard isCurrent, validatedAddressId != nil, existingHomeId != nil,
              let address = addressCheck?.residencyAddress, address.isValid else { return }
        form.address = .init(
            street: address.line1,
            unit: address.line2,
            city: address.city,
            state: address.state,
            zipCode: address.postalCode
        )
        showsClaimedModal = false
        showsConfirmAddressSheet = false
        isClaimingExistingHome = true
        transition(to: .role)
    }

    private func matchesRequiredHome(_ homeId: String?) -> Bool {
        guard let requiredHomeId else { return true }
        return UUID(uuidString: requiredHomeId) != nil && homeId?.lowercased() == requiredHomeId
    }

    private func rejectDifferentHome() {
        addressCheck = nil
        validatedAddressId = nil
        geocodedAddress = nil
        existingHomeId = nil
        isClaimingExistingHome = false
        showsClaimedModal = false
        showsConfirmAddressSheet = false
        errorMessage = "This address does not match the Home you opened. Check its street and apartment, "
            + "or return to My Homes to choose a different Home."
    }

    private func submitExistingHomeClaim(role: AddHomeRole) async {
        guard isCurrent else { retireSession()
            return
        }
        guard let homeId = existingHomeId else {
            errorMessage = "We could not find the existing home record. Please try that address again."
            transition(to: .address)
            return
        }
        guard matchesRequiredHome(homeId) else {
            rejectDifferentHome()
            transition(to: .address)
            return
        }
        if role == .owner {
            // Owner path: verification, not a residency claim.
            pendingEvent = .openClaimOwnership(homeId: homeId)
            return
        }
        guard let address = addressCheck?.residencyAddress, address.isValid else {
            errorMessage = "Check the exact street and apartment again before submitting."
            transition(to: .address)
            return
        }
        isSubmitting = true
        defer { isSubmitting = false }
        do {
            try scope.requireCurrent()
            try creation.prepareResidency(homeId: homeId, address: address, form: form)
            showsSavedCreation = true
            await resolveCreation(.submit)
        } catch {
            guard isCurrent else { retireSession()
                return
            }
            creationReadFailed = true
            errorMessage = error.localizedDescription
        }
    }

    private func submit() async {
        guard isCurrent, !isSubmitting, let role = form.role, validatedAddressId != nil else { return }
        Analytics.track(.ctaAddHomeSubmit)
        if !isOnlineProvider() {
            // P15: surface offline state inline; never silent-queue.
            errorMessage = "You're offline. Try again when you're back online."
            return
        }
        // Existing-home flow: claim it rather than creating a duplicate
        // Home row (RN `useHomeForm.ts:456-473`).
        guard requiredHomeId == nil || (isClaimingExistingHome && matchesRequiredHome(existingHomeId)) else {
            rejectDifferentHome()
            transition(to: .address)
            return
        }
        if isClaimingExistingHome {
            await submitExistingHomeClaim(role: role)
            return
        }
        // Networks & codes only exist on the create path; validate them
        // before we make a Home row we can't attach them to
        // (RN `useHomeForm.ts:450`).
        if isShortAdd { accessItems = [] }
        guard validateAccessItems() else { return }
        isSubmitting = true
        defer { isSubmitting = false }
        let details = form.details
        let short = isShortAdd
        let trimmedNickname = details.nickname.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedDescription = details.description.trimmingCharacters(in: .whitespacesAndNewlines)
        let request = CreateHomeRequest(
            address: form.address.street,
            unitNumber: form.address.unit.isEmpty ? nil : form.address.unit,
            city: form.address.city,
            state: form.address.state,
            zipCode: form.address.zipCode,
            // `createHomeSchema` requires coordinates
            // (`backend/routes/home.js:120-124`); canonical validation
            // supplied them.
            latitude: geocodedAddress?.latitude,
            longitude: geocodedAddress?.longitude,
            // Two steps leave the details out: the server fills them from the county record.
            homeType: short ? nil : details.homeType.rawValue,
            // RN falls back to the street when no nickname is typed
            // (`useHomeForm.ts:302`).
            name: trimmedNickname.isEmpty || short ? form.address.street : trimmedNickname,
            description: trimmedDescription.isEmpty || short ? nil : trimmedDescription,
            bedrooms: short ? nil : Int(details.bedrooms),
            bathrooms: short ? nil : Double(details.bathrooms),
            sqFt: short ? nil : Int(details.sqFt),
            lotSqFt: short ? nil : Int(details.lotSqFt),
            yearBuilt: short ? nil : Int(details.yearBuilt),
            isOwner: role == .owner,
            role: role.claimedRole,
            moveInDate: details.justMoved && !short ? Self.isoToday() : nil,
            noUnitAttestation: noUnitAttested ? true : nil,
            addressId: validatedAddressId,
            floorPlanAnswer: propertySuggestions?.floorPlan?.prompt == nil || short ? nil : floorPlanAnswer,
            countyChecked: propertySuggestions?.countyCheck != nil && countyChecked && !short ? true : nil
        )
        do {
            try scope.requireCurrent()
            showsSavedCreation = true
            try creation.prepare(request: request, form: form, accessItems: accessItems)
            accessItems = []
            await resolveCreation(.submit)
            // Two steps: a saved Home opens Your Place and its verify sheet at once.
            if short, creation.outcome?.state == .completed {
                isSubmitting = false
                await creationPrimaryTapped()
            }
        } catch {
            creationReadFailed = true
            errorMessage = error.localizedDescription
        }
    }

    var showsCreationRecovery: Bool {
        isCurrent && (showsSavedCreation || creationReadFailed || creation.storageFailed)
    }

    var pendingCreation: PendingHomeCreation? {
        isCurrent ? creation.pending : nil
    }

    var creationOutcome: HomeCreationOutcome? {
        isCurrent ? creation.outcome : nil
    }

    var creationStorageUnavailable: Bool {
        creationReadFailed || creation.storageFailed
    }

    /// Finishing opens Your Place for the new Home (from the Place tab). A
    /// residency request, or a creation recovered without its id, opens My homes.
    var completionOpensYourPlace: Bool {
        completionOpensPlace && createdHomeId != nil && !createdResidency
    }

    private var creationPrimaryLabel: String {
        if creationStorageUnavailable || creation.pending == nil { return "Retry recovery" }
        switch creation.outcome?.state {
        case .completed: return completionOpensYourPlace ? "Open Your Place" : "Open My Homes"
        case .rejected, .cancelled: return "Edit details"
        case .pending, nil: return "Try saving again"
        }
    }

    func resumeCreation() async {
        guard isCurrent, !creation.isBusy else { return }
        do {
            try creation.restore()
            creationReadFailed = false
            showsSavedCreation = creation.pending != nil
            guard showsSavedCreation else { return }
            accessItems = []
            await resolveCreation(.check)
        } catch {
            guard isCurrent else { retireSession()
                return
            }
            creationReadFailed = true
            errorMessage = error.localizedDescription
        }
    }

    func suspendCreation() {
        creationRevision += 1
        creation.hide()
        if showsSavedCreation { accessItems = [] }
    }

    func checkCreationStatus() {
        Task { await resumeCreation() }
    }

    func cancelCreation() {
        Task { await resolveCreation(.cancel) }
    }

    private func resolveCreation(_ action: HomeCreationAction) async {
        guard isCurrent, !creation.isBusy else { return }
        let revision = creationRevision
        isSubmitting = true
        defer { isSubmitting = false }
        do {
            let result = try await creation.resolve(action)
            guard isCurrent, revision == creationRevision else { return }
            creationReadFailed = false
            errorMessage = nil
            showsSavedCreation = true
            if result.state == .completed {
                createdHomeId = result.residencyHomeId ?? result.home?.id
                createdResidency = result.residencyHomeId != nil
                createdStreet = form.address.street
            }
        } catch {
            guard isCurrent, revision == creationRevision else { return }
            errorMessage = error.localizedDescription
        }
    }

    private func creationPrimaryTapped() async {
        guard isCurrent, !isSubmitting, !creation.isBusy else { return }
        if creationStorageUnavailable || creation.pending == nil { await resumeCreation()
            return
        }
        guard let outcome = creation.outcome, outcome.isTerminal else {
            await resolveCreation(.submit)
            return
        }
        do {
            let original = creation.pending
            try creation.acknowledge()
            showsSavedCreation = false
            creationReadFailed = false
            errorMessage = nil
            if outcome.state == .completed {
                pendingEvent = .openHomes
            } else if let original {
                form = original.form
                form.step = AddHomeStep.address.rawValue
                invalidateAddress()
                isManualEntry = true
                homeSearchQuery = form.address.street
                accessItems = (original.body.dictValue?["access_secrets"]?.arrayValue ?? []).compactMap {
                    guard let item = $0.dictValue, let raw = item["access_type"]?.stringValue,
                          let type = AddHomeAccessType(rawValue: raw), let label = item["label"]?.stringValue,
                          let secret = item["secret_value"]?.stringValue else { return nil }
                    return AddHomeAccessItem(accessType: type, label: label, secretValue: secret)
                }
                if accessItems.isEmpty { accessItems = [AddHomeAccessItem()] }
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    // MARK: - Chrome derivation

    private func progressLabel(for step: AddHomeStep) -> WizardProgressLabel {
        if isShortAdd, let number = shortStepNumber(step) { return .stepOfWords(current: number, total: 2) }
        if let stepNumber = step.stepNumber {
            return .stepOf(current: stepNumber, total: AddHomeStep.progressTotal)
        }
        return .hidden
    }

    /// Two steps: finding and checking the address is "1 of 2", how you live there "2 of 2".
    private func shortStepNumber(_ step: AddHomeStep) -> Int? {
        switch step {
        case .address, .confirm: 1
        case .role, .review: 2
        case .success: nil
        }
    }

    private func progressFraction(for step: AddHomeStep) -> Double? {
        if isShortAdd { return shortStepNumber(step).map { Double($0) / 2 } }
        guard let stepNumber = step.stepNumber else { return nil }
        return Double(stepNumber) / Double(AddHomeStep.progressTotal)
    }

    private func leadingControl(for step: AddHomeStep) -> WizardLeadingControl {
        switch step {
        case .address, .success: .close
        case .confirm, .role, .review: .back
        }
    }

    private func title(for step: AddHomeStep) -> String {
        if isShortAdd, step != .success { return "Add your home" }
        return switch step {
        case .address: "Find your home"
        default: "Add home"
        }
    }

    private func primaryCTALabel(for step: AddHomeStep) -> String {
        if isShortAdd {
            switch step {
            // One name through "1 of 2": finding the address, then its check.
            case .address, .confirm: return "This is my home"
            case .role, .review: return isClaimingExistingHome ? "Submit claim" : "Add home"
            case .success: break
            }
        }
        return switch step {
        case .address, .confirm, .role: "Continue"
        case .review: isClaimingExistingHome ? "Submit claim" : "Submit"
        case .success: completionOpensYourPlace ? "Open Your Place" : "Open My Homes"
        }
    }

    private func secondaryCTA(for step: AddHomeStep) -> WizardSecondaryCTA? {
        guard step == .success else { return nil }
        return WizardSecondaryCTA(label: "Done", identifier: "addHomeBackToHub")
    }

    private func primaryEnabled(for step: AddHomeStep) -> Bool {
        switch step {
        case .address: form.address.isComplete
        case .confirm:
            !isCheckingAddress && errorMessage == nil && isGeocodeResolved && validatedAddressId != nil && !showsClaimedModal
        case .role: form.role != nil && validatedAddressId != nil
        case .review: form.role != nil && validatedAddressId != nil
        case .success: createdHomeId != nil
        }
    }

    /// Whether the wizard is "dirty" enough to warrant a discard confirm
    /// when the user taps X on step 1 / success step.
    private var dirtyForCloseConfirm: Bool {
        currentStep != .success
            && (
                selectedHomeID != nil
                    || (!homeSearchQuery.isEmpty && homeSearchQuery != prefilledSearchQuery)
                    || [form.address.street, form.address.unit, form.address.city, form.address.state, form.address.zipCode]
                    .contains { !$0.isEmpty }
            )
    }
}

private func normalizedAddHomeZip(_ value: String) -> String {
    value.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
}

/// The five user-facing input fields in step 1.
public enum AddressField: String, Sendable, CaseIterable {
    case street
    case unit
    case city
    case state
    case zip
}

// MARK: - Steps listed beside the wizard on a big screen

extension AddHomeWizardViewModel: WizardStepNaming {
    /// The steps' short names, listed down the left of the wizard on a big screen (`WizardShell`).
    /// The short add's two follow its readout once the switch is known, as the readout's count does.
    var stepNames: [String] {
        isShortAdd ? Self.shortStepNames : Self.fullStepNames
    }

    private static let shortStepNames = ["Find your home", "How you live there"]
    private static let fullStepNames = ["Find the address", "Confirm it", "Your role", "Review"]
}
