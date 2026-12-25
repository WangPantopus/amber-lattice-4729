//
//  PlaceStoreReads.swift
//  Pantopus
//
//  A home's (or saved place's) intelligence through the screen store: the
//  Place dashboard, its detail pages and Today share one copy, so moving
//  between them shows what's already loaded and a return inside the fresh
//  window sends no request (Instant Screens contract sections 4 and 6).
//

import SwiftUI

@MainActor
enum PlaceStoreReads {
    /// The sections the Today tab renders, so it asks the server for only
    /// those (contract section 8, "Today on the phones"): the sky, weather,
    /// air, alerts, sun, "good day to", the address calendar, the radon card
    /// and the ballot card, plus the home type and block density the sky draws.
    static let todaySections: [PlaceSectionID] = [
        .weather, .airQuality, .alerts, .sunriseSunset, .goodDayTo, .addressCalendar,
        .leadRadon, .blockDensity, .civicElection, .yourHome
    ]

    static func endpoint(homeId: String, savedPlaceId: String?, sections: [PlaceSectionID]? = nil) -> Endpoint {
        savedPlaceId.map { SavedPlacesEndpoints.today(id: $0) }
            ?? PlaceEndpoints.intelligence(homeId: homeId, sections: sections)
    }

    /// The shared copy, when it may show before the re-check. A screen that
    /// asks for some sections also takes the full copy (the dashboard's).
    static func peek(
        homeId: String,
        savedPlaceId: String? = nil,
        sections: [PlaceSectionID]? = nil
    ) -> ScreenSnapshot<PlaceIntelligence>? {
        guard allowsCopy(homeId: homeId, savedPlaceId: savedPlaceId) else { return nil }
        let store = ScreenStore.shared
        if let own = store.peek(endpoint(homeId: homeId, savedPlaceId: savedPlaceId, sections: sections), as: PlaceIntelligence.self) {
            return own.checkingAlerts()
        }
        guard sections != nil, savedPlaceId == nil else { return nil }
        return store.peek(endpoint(homeId: homeId, savedPlaceId: nil), as: PlaceIntelligence.self)?.checkingAlerts()
    }

    /// Each Home is judged by its own entry. The list as a whole waits for the
    /// server while one Home on it is a guest's or ends on a date; an owner's
    /// other Home doesn't wait with it (`HouseholdHomes`).
    static func allowsCopy(homeId: String, savedPlaceId: String? = nil) -> Bool {
        if savedPlaceId != nil { return true }
        guard let list = HomesStoreReads.peekMyHomes()?.value else { return HouseholdHomes.contains(homeId) }
        return list.homes.first { $0.id == homeId }?.showsCopyBeforeRecheck == true
    }

    /// The shared copy if fresh, else one (shared) request. `force` for pull
    /// to refresh, Try again and change signals.
    static func load(
        homeId: String,
        savedPlaceId: String? = nil,
        sections: [PlaceSectionID]? = nil,
        kind: ScreenDataKind,
        force: Bool = false
    ) async throws -> ScreenSnapshot<PlaceIntelligence> {
        // The intelligence's viewer role does not carry an access expiry.
        // My Homes supplies it; a temporary member must re-check even while
        // the Place copy is fresh, and cannot keep the Today subset either.
        var household = false
        if savedPlaceId == nil, force, allowsCopy(homeId: homeId) {
            // A household's own Home asks for its access and its place together. Where the
            // access has changed, the place is asked for again below, as anyone else's is.
            async let place = read(homeId: homeId, savedPlaceId: nil, sections: sections, kind: kind, force: true, household: true)
            household = try await isHousehold(homeId, force: true)
            let snapshot = try await place
            if household { return snapshot }
        } else if savedPlaceId == nil {
            household = try await isHousehold(homeId, force: force)
        }
        // A fresh full copy (the dashboard's) serves a screen that wants only some sections.
        if !force, sections != nil, savedPlaceId == nil, let full = peek(homeId: homeId), full.isFresh {
            return full
        }
        return try await read(
            homeId: homeId, savedPlaceId: savedPlaceId, sections: sections, kind: kind, force: force, household: household
        )
    }

    private static func isHousehold(_ homeId: String, force: Bool) async throws -> Bool {
        let homes = try await HomesStoreReads.myHomes(force: force).value
        return homes.homes.first { $0.id == homeId }?.showsCopyBeforeRecheck == true
    }

    // swiftlint:disable:next function_parameter_count
    private static func read(
        homeId: String,
        savedPlaceId: String?,
        sections: [PlaceSectionID]?,
        kind: ScreenDataKind,
        force: Bool,
        household: Bool
    ) async throws -> ScreenSnapshot<PlaceIntelligence> {
        // A saved place is the account's own address: no household check.
        var gate: (@Sendable (PlaceIntelligence) -> Bool)?
        if savedPlaceId == nil {
            gate = { intelligence in household && PlaceStoreReads.showsBeforeRecheck(intelligence) }
        }
        // Today turns over at midnight in the place's time zone (the last
        // copy names it); the phone's stands in until one has.
        let zone = peek(homeId: homeId, savedPlaceId: savedPlaceId, sections: sections)?.value.timeZone
            .flatMap(TimeZone.init(identifier:)) ?? .current
        let snapshot = try await ScreenStore.shared.load(
            endpoint(homeId: homeId, savedPlaceId: savedPlaceId, sections: sections),
            as: PlaceIntelligence.self,
            kind: kind,
            topics: topics(homeId: homeId, savedPlaceId: savedPlaceId),
            force: force,
            expiresAt: nextMidnight(in: zone),
            showsBeforeRecheck: gate
        )
        return snapshot.checkingAlerts()
    }

    /// The change topics a home's (or saved place's) copy goes out of date by.
    static func topics(homeId: String, savedPlaceId: String?) -> Set<String> {
        var topics: Set<String> = [ScreenTopic.today]
        if savedPlaceId == nil, !homeId.isEmpty {
            topics.formUnion([ScreenTopic.home(homeId), ScreenTopic.place(homeId)])
        }
        return topics
    }

    /// Whether a change signal concerns a home's Place screen, or names no
    /// topics (a reconnect). Plans and chats change nothing it shows, and
    /// loading for them would only read its tasks and access again. The bell
    /// has its own read.
    static func affects(homeId: String) -> (Notification) -> Bool {
        let shown = topics(homeId: homeId, savedPlaceId: nil).union([ScreenTopic.homes])
        return { note in
            guard let named = note.userInfo?["topics"] as? Set<String> else { return true }
            return !named.isDisjoint(with: shown)
        }
    }

    /// Owners and household roles see the last copy while access is
    /// re-checked; guests and service providers ("nonresident") wait for the
    /// re-check (founder decision 3, 2026-10-09). An unknown role waits too.
    nonisolated static func showsBeforeRecheck(_ intelligence: PlaceIntelligence) -> Bool {
        ["owner", "renter", "member"].contains(intelligence.viewer?.role ?? "")
    }

    static func nextMidnight(after date: Date = Date(), in zone: TimeZone = .current) -> Date {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        return calendar.nextDate(after: date, matching: DateComponents(hour: 0, minute: 0, second: 0), matchingPolicy: .nextTime)
            ?? date.addingTimeInterval(24 * 3600)
    }
}

/// The Homes the last home list called the person's own household, with no end
/// date: their copies may show before the re-check even while the list may not.
/// Kept in memory for this sign-in only.
@MainActor
enum HouseholdHomes {
    private static var account: String?
    private static var ids: Set<String> = []

    static func note(_ list: MyHomesResponse) {
        account = ScreenStore.account(of: .shared)
        ids = Set(list.homes.filter(\.showsCopyBeforeRecheck).map(\.id))
    }

    static func contains(_ homeId: String) -> Bool {
        guard let account, account == ScreenStore.account(of: .shared) else { return false }
        return ids.contains(homeId)
    }
}

extension ScreenSnapshot where Value == PlaceIntelligence {
    /// Weather alerts show for 30 minutes after the server checked them
    /// (Today alerts' max shown age); an older copy's empty check is not an
    /// all-clear.
    func checkingAlerts(now: Date = Date()) -> ScreenSnapshot<PlaceIntelligence> {
        let tooOld = now.timeIntervalSince(fetchedAt) > ScreenDataKind.todayAlerts.maxShownAge
        return ScreenSnapshot(
            value: value.markingUncheckedAlerts(tooOld: tooOld),
            fetchedAt: fetchedAt,
            isFresh: isFresh,
            refreshFailed: refreshFailed,
            kind: kind
        )
    }
}

extension PlaceIntelligence {
    /// What a page already shows, with `checkingAlerts()`'s rule: the page with its alerts said to be unavailable once
    /// the check behind them is too old to say "none", else nil (nothing changes).
    func markingAlerts(checkedAt: Date?, now: Date = Date()) -> PlaceIntelligence? {
        guard let checkedAt, now.timeIntervalSince(checkedAt) > ScreenDataKind.todayAlerts.maxShownAge else { return nil }
        let marked = markingUncheckedAlerts(tooOld: true)
        return marked == self ? nil : marked
    }
}

extension View {
    /// A page of a Home's weather alerts that stays open runs `recheck` when the check behind them gets too old to say
    /// "none". An older one is read again as the page shows.
    func rechecksOldAlerts(checkedAt: Date?, recheck: @escaping @MainActor () async -> Void) -> some View {
        task(id: checkedAt) {
            let limit = checkedAt?.addingTimeInterval(ScreenDataKind.todayAlerts.maxShownAge)
            guard let left = limit?.timeIntervalSinceNow, left > 0 else { return }
            do { try await Task.sleep(for: .seconds(left + 1)) } catch { return }
            await recheck()
        }
    }
}

extension PlaceStoreReads {
    static func previewCopy(id: String) -> ScreenSnapshot<PlaceIntelligence>? {
        ScreenStore.shared.peek(SavedPlacesEndpoints.preview(id: id), as: PlacePreview.self)?.publicDetails()
    }

    static func previewDetails(id: String, force: Bool) async throws -> ScreenSnapshot<PlaceIntelligence> {
        let copy = try await ScreenStore.shared.load(
            SavedPlacesEndpoints.preview(id: id),
            as: PlacePreview.self,
            kind: .today,
            topics: [ScreenTopic.savedPlaces, ScreenTopic.today],
            force: force
        )
        return copy.publicDetails()
    }
}

private extension ScreenSnapshot where Value == PlacePreview {
    func publicDetails() -> ScreenSnapshot<PlaceIntelligence> {
        let order: [(PlaceGroup, String)] = [
            (.riskReadiness, "Risk & readiness"), (.healthEnvironment, "Health & environment"), (.civic, "Civic")
        ]
        let available = value.status == .ready || value.status == .partial
        let groups = order.compactMap { group, label -> PlaceGroupBlock? in
            let sections = (available ? value.sections ?? [] : []).filter {
                $0.group == group && $0.band == .a && $0.access != .locked
            }
            return sections.isEmpty ? nil : PlaceGroupBlock(group: group, label: label, sections: sections)
        }
        let address = value.place
        let intel = PlaceIntelligence(
            place: PlaceAddressRef(
                label: address?.address ?? "",
                line1: address?.address ?? "",
                city: address?.city ?? "",
                state: address?.state ?? "",
                postalCode: address?.zipcode
            ),
            tier: .t1,
            verifyAvailable: false,
            regionSupported: value.status != .unsupportedRegion,
            generatedAt: "",
            groups: groups
        )
        return ScreenSnapshot<PlaceIntelligence>(
            value: intel,
            fetchedAt: fetchedAt,
            isFresh: isFresh,
            refreshFailed: refreshFailed,
            kind: kind
        )
    }
}
