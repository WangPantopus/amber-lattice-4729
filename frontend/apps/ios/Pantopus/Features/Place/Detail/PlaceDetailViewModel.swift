//
//  PlaceDetailViewModel.swift
//  Pantopus
//
//  Container VM for a Place group-detail page (W2.3). Fetches the home's
//  PlaceIntelligence (the same payload the dashboard uses — a warm cache
//  hit on tap-through) and exposes the four render states; the view
//  extracts the page's group sections via `PlaceDetailGroup`.
//

import SwiftUI

@Observable
@MainActor
final class PlaceDetailViewModel {
    enum State {
        case loading
        case loaded(PlaceIntelligence)
        case error(message: String)
    }

    private(set) var state: State = .loading
    /// The error is the server refusing this account the place (403): a
    /// retry can't change it, so the views drop their Try again.
    private(set) var accessDenied = false
    /// When the server last confirmed the shown copy.
    private(set) var loadedAt: Date?
    /// Set when a pull to refresh fails while the content stays on screen.
    var refreshFailureMessage: String?
    /// Counts the pulls to refresh and Try agains: the cards with a read of their own ask again with each.
    private(set) var refreshes = 0
    let homeId: String
    let savedPlaceId: String?
    /// Today for the city around someone with no address yet (TABCARD 4a),
    /// from `POST /api/saved-places/area/today`: neither a Home nor a saved place.
    let area: TodayArea?
    /// The Home whose household calendar this page reads and changes (the
    /// pickup day, the radon kit): none for a saved place, an area or a claim in review.
    var calendarHomeId: String? {
        savedPlaceId == nil && area == nil && !claimView ? homeId : nil
    }

    /// One place's page apart from another's (an area's moved point is another page).
    var identity: String {
        savedPlaceId ?? area?.identity ?? homeId
    }

    /// The shown copy may stay while the page is away: a household's own Home,
    /// a saved place, or the account's own area.
    var keepsCopy: Bool {
        area != nil || PlaceStoreReads.allowsCopy(homeId: homeId, savedPlaceId: savedPlaceId)
    }

    /// Someone whose claim on this Home is in review sees its public view: the
    /// server sends T1 with no verify step (a private setup verifies by mail).
    /// Today says so up front, before the copy loads.
    var claimView: Bool {
        if claimInReview { return true }
        if area != nil { return false }
        if case let .loaded(intel) = state { return savedPlaceId == nil && intel.tier == .t1 && intel.verifyAvailable == false }
        return false
    }

    /// Made for a claim in review (Today's claimed address).
    let claimInReview: Bool

    let group: PlaceDetailGroup
    /// The host's real verification flows (the dashboard's verify sheet doors).
    let onStartVerify: ((PlaceVerifyMethod) -> Void)?
    /// The status of a residency document already in review (the Waiting Room).
    let onOpenVerificationStatus: (() -> Void)?
    /// "Tax appeal" for this Home; nil where the page has no Home.
    let onOpenTaxAppeal: (() -> Void)?
    /// A locked section's "Verify address" shows the verify sheet.
    var showVerify = false

    private(set) var fallbackCalendar: PlaceAddressCalendarData?
    private var fallbackRequested = false
    private let sessionScope: HomeClaimSessionScope
    private let api: APIClient
    private var copyRevision = 0

    init(
        homeId: String,
        group: PlaceDetailGroup,
        api: APIClient = .shared,
        savedPlaceId: String? = nil,
        claimInReview: Bool = false,
        area: TodayArea? = nil,
        onStartVerify: ((PlaceVerifyMethod) -> Void)? = nil,
        onOpenVerificationStatus: (() -> Void)? = nil,
        onOpenTaxAppeal: (() -> Void)? = nil
    ) {
        self.homeId = homeId
        self.savedPlaceId = savedPlaceId
        self.claimInReview = claimInReview
        self.area = area
        self.group = group
        self.api = api
        sessionScope = HomeClaimSessionScope(api: api)
        self.onStartVerify = onStartVerify
        self.onOpenVerificationStatus = onOpenVerificationStatus
        self.onOpenTaxAppeal = onOpenTaxAppeal
        // The first frame is the copy another page already holds, where it may show before the re-check.
        if let copy = storedCopy { show(copy) }
    }

    /// Guests and service providers can't verify this address (server `verify_available`),
    /// and neither can someone whose claim is in review: their locks say who an item is for.
    var nonResidentViewer: Bool {
        if case let .loaded(intel) = state { return (intel.tier == .t3 && intel.verifyAvailable == false) || claimView }
        return false
    }

    /// The viewer set this Home up and hasn't verified it (T1): every lock is the verify step.
    var verifiesFirst: Bool {
        if case let .loaded(intel) = state { return intel.verifiesFirst }
        return false
    }

    /// The tap for a locked section's "Verify address"; nil where no flow is wired
    /// or the viewer can't verify this address.
    var verifyAction: (() -> Void)? {
        guard onStartVerify != nil, !nonResidentViewer else { return nil }
        return { [weak self] in self?.showVerify = true }
    }

    /// For someone verified by a fast check (FASTVERIFY): the proof the mail-level cards still need, and its screen.
    /// Nil for everyone else, and while the options are off or not read yet.
    var neededProof: PlaceNeededProof? {
        guard let onStartVerify, let options = HomeVerifyOptionsStore.shared.cached(homeId: homeId), options.needsMail else { return nil }
        if options.offers(.mail) { return .mailedCode { onStartVerify(.mail) } }
        if options.offers(.document) { return .document { onStartVerify(.document) } }
        return options.option(.document)?.reason == "IN_REVIEW" ? .inReview(onOpenVerificationStatus) : nil
    }

    /// Reads the verify options on a page with a mail-level card: a link may open it before Place has read them, and
    /// they change after a document is sent.
    func loadNeededProof() async {
        guard onStartVerify != nil, [.identity, .block, .risk, .money].contains(group) else { return }
        let store = HomeVerifyOptionsStore.shared
        guard store.cached(homeId: homeId)?.level != .proven else { return }
        await store.load(homeId: homeId)
    }

    func load() async {
        if case .loaded = state, keepsCopy { return }
        // The dashboard or Today may already hold this copy (one store entry).
        if let copy = storedCopy {
            show(copy)
            await fetch(quietly: true, force: false)
            return
        }
        await fetch(quietly: false, force: false)
    }

    private var usesPreview: Bool {
        savedPlaceId != nil && group != .today
    }

    private var storedCopy: ScreenSnapshot<PlaceIntelligence>? {
        if let area { return TodayAreaStore.shared.keptToday(for: area) }
        if usesPreview, let savedPlaceId { return PlaceStoreReads.previewCopy(id: savedPlaceId) }
        return PlaceStoreReads.peek(homeId: homeId, savedPlaceId: savedPlaceId, sections: sections)
    }

    /// Coming back: the shown copy stays; the store refreshes it quietly only
    /// once it is out of date (Today: 10 minutes, and at midnight).
    func refreshIfStale() async {
        guard case .loaded = state else {
            await load()
            return
        }
        await fetch(quietly: true, force: false)
    }

    /// Pull to refresh and Try again: always fetches now.
    func refresh() async {
        refreshes += 1
        await fetch(quietly: false, force: true)
    }

    /// An alerts check that found none says so for 30 minutes, on a page that stays open too.
    private func markOldAlerts() {
        guard case let .loaded(shown) = state, let marked = shown.markingAlerts(checkedAt: loadedAt) else { return }
        state = .loaded(marked)
    }

    /// A change signal concerns this page's copy: one of its topics (`today`,
    /// `home:{id}`, `place:{id}`), or its kind after a reconnect.
    func isAffected(by note: Notification) -> Bool {
        PlaceStoreReads.topics(homeId: homeId, savedPlaceId: savedPlaceId).contains { note.names(topic: $0) }
            || note.names(kind: storeKind)
            || (savedPlaceId != nil && note.names(topic: ScreenTopic.savedPlaces))
    }

    private var storeKind: ScreenDataKind {
        group == .today ? .today : .place
    }

    /// Today asks for only the sections it renders; detail pages read the full copy.
    private var sections: [PlaceSectionID]? {
        group == .today && savedPlaceId == nil ? PlaceStoreReads.todaySections : nil
    }

    private func show(_ snapshot: ScreenSnapshot<PlaceIntelligence>) {
        guard loadedAt != snapshot.fetchedAt || !isLoaded else { return }
        accessDenied = false
        loadedAt = snapshot.fetchedAt
        state = .loaded(snapshot.value)
    }

    private var isLoaded: Bool {
        if case .loaded = state { return true }
        return false
    }

    @discardableResult
    func discardTemporaryCopy() -> Bool {
        guard !keepsCopy else { return false }
        copyRevision += 1
        state = .loading
        loadedAt = nil
        fallbackRequested = false
        fallbackCalendar = nil
        return true
    }

    /// A failed fetch keeps loaded content on screen (a pull to refresh says
    /// so in a toast). A refusal (403 or 404) replaces it with the server's
    /// answer, and with nothing loaded the error shows.
    private func fetch(quietly: Bool, force: Bool) async {
        discardTemporaryCopy()
        markOldAlerts()
        let revision = copyRevision
        let hadFallback = fallbackCalendar != nil
        do {
            let snapshot: ScreenSnapshot<PlaceIntelligence> = if let area {
                try await TodayAreaStore.shared.today(for: area, force: force)
            } else if usesPreview, let savedPlaceId {
                try await PlaceStoreReads.previewDetails(id: savedPlaceId, force: force)
            } else {
                try await PlaceStoreReads.load(
                    homeId: homeId, savedPlaceId: savedPlaceId, sections: sections, kind: storeKind, force: force
                )
            }
            try Task.checkCancellation()
            guard revision == copyRevision else { return }
            refreshFailureMessage = snapshot.refreshFailed ? "Couldn't refresh. Showing saved information." : nil
            show(snapshot)
            // A refresh asks for the fallback calendar again; the shown one
            // stays until the new one arrives.
            if !quietly {
                fallbackRequested = false
                if hadFallback { await loadFallbackCalendar() }
            }
        } catch is CancellationError {
            return
        } catch {
            guard revision == copyRevision, !Task.isCancelled else { return }
            let apiError = error as? APIError
            if case .loaded = state, !Self.isRefusal(apiError), keepsCopy {
                if !quietly { refreshFailureMessage = "Couldn't refresh. Pull down to try again." }
                return
            }
            if case .forbidden = apiError { accessDenied = true } else { accessDenied = false }
            fallbackRequested = false
            fallbackCalendar = nil
            loadedAt = nil
            state = .error(message: apiError?.errorDescription ?? "Couldn't load this section.")
        }
    }

    private static func isRefusal(_ error: APIError?) -> Bool {
        switch error {
        case .forbidden, .notFound: true
        default: false
        }
    }

    func loadFallbackCalendar() async {
        guard let id = calendarHomeId, !fallbackRequested else { return }
        fallbackRequested = true
        do {
            try sessionScope.requireCurrent()
            let response: AddressCalendarResponse = try await api.request(AddressCalendarEndpoints.calendar(homeId: id))
            try Task.checkCancellation()
            try sessionScope.requireCurrent()
            fallbackCalendar = response.calendar
        } catch {
            // A failed refresh keeps the shown calendar; another account never sees it.
            if !sessionScope.isCurrent { fallbackCalendar = nil }
        }
    }

    /// The sections that belong to this detail page, in contract order.
    func sections(in intel: PlaceIntelligence) -> [PlaceSectionEnvelope] {
        let groups = Set(group.groups)
        return intel.groups
            .filter { groups.contains($0.group) }
            .flatMap(\.sections)
    }

    /// Find a single section across the payload (for bespoke detail cards).
    func section(_ id: PlaceSectionID, in intel: PlaceIntelligence) -> PlaceSectionEnvelope? {
        for g in intel.groups {
            for s in g.sections where s.id == id {
                return s
            }
        }
        return nil
    }
}
