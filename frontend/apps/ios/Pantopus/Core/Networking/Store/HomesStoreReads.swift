//
//  HomesStoreReads.swift
//  Pantopus
//
//  My Homes and saved places through the screen store, so every screen that
//  needs "which homes do I have" (Today, You, the Place switcher, My Homes)
//  shares one copy and one request (Instant Screens contract section 6).
//

import Foundation

@MainActor
enum HomesStoreReads {
    /// `GET /api/homes/my-homes`. The copy shows before the re-check only when
    /// every home on it is an owner's or household member's with open-ended
    /// access (founder decision 3, 2026-10-09) or one the person asked to claim
    /// or join (founder, 2026-10-27); a list with a guest, service provider or
    /// expiring access waits for the server each time.
    static func myHomes(store: ScreenStore = .shared, force: Bool = false) async throws -> ScreenSnapshot<MyHomesResponse> {
        let gate: @Sendable (MyHomesResponse) -> Bool = { $0.homes.allSatisfy(\.showsInListBeforeRecheck) }
        let snapshot = try await store.load(
            HomesEndpoints.myHomes(),
            as: MyHomesResponse.self,
            kind: .homes,
            topics: [ScreenTopic.homes],
            force: force,
            showsBeforeRecheck: gate
        )
        // Today or Place first on the bar, the next time the app opens (`RootTabOrder`).
        if store === ScreenStore.shared {
            RootTabOrder.note(snapshot.value)
            HouseholdHomes.note(snapshot.value)
        }
        return snapshot
    }

    static func peekMyHomes() -> ScreenSnapshot<MyHomesResponse>? {
        ScreenStore.shared.peek(HomesEndpoints.myHomes(), as: MyHomesResponse.self)
    }

    /// The default shared Home, when the list of homes is already here: a search for people to write to also looks among
    /// who lives there.
    static var knownHomeId: String? {
        peekMyHomes()?.value.defaultSharedHome?.id
    }

    /// The Home "What do you need?" is about: the default one while the person is a verified resident of it; nil leaves
    /// it to the server, which takes their first verified Home.
    static var requestHomeId: String? {
        guard let home = peekMyHomes()?.value.defaultSharedHome,
              home.occupancy?.verificationStatus == "verified" else { return nil }
        return home.id
    }

    /// `GET /api/homes/my-ownership-claims`: the person's own claims, one copy
    /// for My claims, My homes, Place and Today. A claim makes its Home theirs
    /// only once it's approved, so until then those screens name the claim in
    /// review. Their own entries, so the copy shows at once, like their homes.
    static func myClaims(store: ScreenStore = .shared, force: Bool = false) async throws -> ScreenSnapshot<MyOwnershipClaimsResponse> {
        try await store.load(
            HomesEndpoints.myOwnershipClaims(),
            as: MyOwnershipClaimsResponse.self,
            kind: .homes,
            topics: [ScreenTopic.homes],
            force: force
        )
    }

    static func peekMyClaims(store: ScreenStore = .shared) -> ScreenSnapshot<MyOwnershipClaimsResponse>? {
        store.peek(HomesEndpoints.myOwnershipClaims(), as: MyOwnershipClaimsResponse.self)
    }

    /// `GET /api/saved-places`: the account's own saved addresses, one copy
    /// for every screen that lists them.
    static func savedPlaces(store: ScreenStore = .shared, force: Bool = false) async throws -> ScreenSnapshot<SavedPlacesListResponse> {
        try await store.load(
            SavedPlacesEndpoints.list(),
            as: SavedPlacesListResponse.self,
            kind: .you,
            topics: [ScreenTopic.homes, ScreenTopic.savedPlaces],
            force: force
        )
    }

    static func peekSavedPlaces(store: ScreenStore = .shared) -> ScreenSnapshot<SavedPlacesListResponse>? {
        store.peek(SavedPlacesEndpoints.list(), as: SavedPlacesListResponse.self)
    }

    /// A save or removal went through: the kept list is read again next time,
    /// and (with `notify`) an open Saved places screen refreshes.
    static func savedPlacesChanged(store: ScreenStore = .shared, notify: Bool = true) {
        store.markStale(topics: [ScreenTopic.savedPlaces])
        if notify { NotificationCenter.default.post(name: .savedPlacesDidChange, object: nil) }
    }
}

extension MyHomesResponse {
    /// Where the person lives: their default Home, else the first with a place on the map. The list is newest first, so
    /// its first Home may be one they rent out.
    var livingAt: HomeLocation? {
        homes.first { $0.id == defaultHomeId }?.location ?? homes.lazy.compactMap(\.location).first
    }
}

extension MyHome {
    /// Owners and household roles with open-ended access, and the person's
    /// own private setup, may see a copy before the re-check. Guests, service
    /// providers, unknown contexts and expiring access may not.
    var showsCopyBeforeRecheck: Bool {
        guard hasValidListContext, occupancy?.endAt == nil, occupancy?.accessEndAt == nil else { return false }
        if accessKind == "private_setup" { return true }
        let household = ["owner", "admin", "manager", "lease_resident", "member", "restricted_member"]
        return hasSharedAccess && household.contains(roleBase ?? "")
    }

    /// The homes list may also show a Home the person asked to claim or join
    /// (still in verification) before the re-check: it's their own request
    /// (founder, 2026-10-27). A Home's own screens keep `showsCopyBeforeRecheck`.
    var showsInListBeforeRecheck: Bool {
        showsCopyBeforeRecheck || (accessKind == "verification" && hasValidListContext
            && occupancy?.endAt == nil && occupancy?.accessEndAt == nil)
    }
}
