//
//  UniversalSearchViewModel+Sources.swift
//  Pantopus
//
//  Where the main search looks: the five sources, each read on its own and drawn as the same row.
//

import Foundation

/// Where the next page of tasks starts, for the words it goes on from.
struct UniversalSearchTaskPage: Equatable {
    let words: String
    let offset: Int
}

extension UniversalSearchViewModel {
    // MARK: - Tasks

    func fetchTasks(query text: String, limit: Int) async throws -> [UniversalSearchResult] {
        try await taskPage(query: text, limit: limit, offset: 0)
    }

    /// The same search as the Tasks screen's own: what the words find anywhere, the nearest first.
    private func taskPage(query text: String, limit: Int, offset: Int) async throws -> [UniversalSearchResult] {
        let response: UniversalSearchGigsResponse = try await api.request(
            GigsEndpoints.search(text, near: DeviceLocationProvider.shared.cachedCoordinate(), limit: limit, offset: offset)
        )
        if !Task.isCancelled {
            let hasMore = response.hasMore(offset: offset, limit: limit)
            moreTasks = hasMore ? UniversalSearchTaskPage(words: text, offset: offset + response.gigs.count) : nil
        }
        return response.gigs.map { gig in
            UniversalSearchResult(
                id: gig.id,
                kind: .task,
                title: gig.title?.nonEmpty ?? "Untitled Task",
                subtitle: gig.category?.nonEmpty,
                meta: Self.priceLabel(gig.price),
                imageURL: gig.posterProfilePictureURL.flatMap(URL.init(string:)),
                destination: .task(gigId: gig.id)
            )
        }
    }

    /// "Show more" under the "Tasks" tab.
    func loadMoreTasks() async {
        guard let page = moreTasks, page.words == trimmedQuery, activeTab == .tasks else { return }
        // Asked once; a page that didn't come can be asked for again.
        moreTasks = nil
        let rows = try? await taskPage(query: page.words, limit: 20, offset: page.offset)
        guard page.words == trimmedQuery else { return }
        if let rows { showMoreTasks(rows) } else { moreTasks = page }
    }

    // MARK: - The other sources

    func fetchPeople(query text: String, limit: Int) async throws -> [UniversalSearchResult] {
        let response: UniversalSearchPeopleResponse = try await api.request(
            UniversalSearchEndpoints.people(query: text, limit: limit)
        )
        return response.users.map { user in
            // A made-up username (user_…) is never shown as a name or a handle.
            let name = user.name?.nonEmpty ?? MadeUpUsername.chosen(user.username) ?? "Someone nearby"
            return UniversalSearchResult(
                id: user.id,
                kind: .person,
                title: name,
                subtitle: MadeUpUsername.handle(user.username),
                meta: Self.locality(city: user.city, state: user.state),
                imageURL: user.profilePicture.flatMap(URL.init(string:)),
                destination: .person(userId: user.id)
            )
        }
    }

    func fetchBeacons(query text: String, limit: Int) async throws -> [UniversalSearchResult] {
        let response: UniversalSearchProfilesResponse = try await api.request(
            UniversalSearchEndpoints.profiles(query: text, limit: limit)
        )
        return response.results
            // RN `src/app/discover.tsx:151` drops non-Beacon rows.
            .filter { $0.type == "public_profile" }
            .map { profile in
                UniversalSearchResult(
                    id: profile.id,
                    kind: .beacon,
                    title: profile.title?.nonEmpty ?? "Beacon",
                    subtitle: profile.subtitle?.nonEmpty,
                    meta: profile.meta?.nonEmpty,
                    imageURL: profile.imageUrl.flatMap(URL.init(string:)),
                    destination: .beacon(handle: Self.beaconHandle(for: profile))
                )
            }
    }

    func fetchHomes(query text: String, limit: Int) async throws -> [UniversalSearchResult] {
        let response: UniversalSearchHomesResponse = try await api.request(
            UniversalSearchEndpoints.homes(query: text, limit: limit)
        )
        return response.homes.map { home in
            let ownerAvatar: String? = home.owner?.profilePictureURL
            return UniversalSearchResult(
                id: home.id,
                kind: .home,
                title: home.name?.nonEmpty ?? home.address?.nonEmpty ?? "Home",
                subtitle: home.homeType?.nonEmpty,
                meta: Self.locality(city: home.city, state: home.state),
                imageURL: ownerAvatar.flatMap(URL.init(string:)),
                destination: .home(homeId: home.id, isMember: home.isMember ?? false)
            )
        }
    }

    func fetchBusinesses(query text: String, limit: Int) async throws -> [UniversalSearchResult] {
        let here = Self.here
        let response: UniversalSearchBusinessesResponse = try await api.request(
            UniversalSearchEndpoints.businesses(
                query: text,
                limit: limit,
                includeListings: BusinessMapFlags.shared.isOn,
                latitude: here?.latitude,
                longitude: here?.longitude
            )
        )
        let accounts = response.businesses.map { business in
            UniversalSearchResult(
                id: business.id,
                kind: .business,
                title: business.name?.nonEmpty ?? business.username?.nonEmpty ?? "Business",
                subtitle: business.businessType?.nonEmpty,
                meta: Self.locality(city: business.city, state: business.state),
                imageURL: business.profilePictureURL.flatMap(URL.init(string:)),
                destination: .business(businessId: business.id)
            )
        }
        let around = here.map { UserCoordinate(latitude: $0.latitude, longitude: $0.longitude, accuracyMeters: 0) }
        let catalogRows = (response.listings ?? []).map { listing in
            UniversalSearchResult(
                id: "listing:\(listing.id)",
                kind: .business,
                title: listing.name,
                subtitle: listing.category.map(BusinessMapWords.kindLabel),
                meta: BusinessMapWords.place(of: listing),
                imageURL: nil,
                destination: .businessListing(listing, around: around)
            )
        }
        return Array((accounts + catalogRows).prefix(limit))
    }

    // MARK: - Helpers

    /// `"City, ST"` — nil when neither half is present.
    static func locality(city: String?, state: String?) -> String? {
        [city?.nonEmpty, state?.nonEmpty]
            .compactMap { $0 }
            .joined(separator: ", ")
            .nonEmpty
    }

    /// `$80` — RN renders `$${Number(price).toFixed(0)}`.
    static func priceLabel(_ price: Double?) -> String? {
        guard let price else { return nil }
        return "$\(Int(price.rounded()))"
    }

    /// Pull the Beacon handle out of the profile row's `href`, falling
    /// back to the `@handle` subtitle then the row id. Mirrors RN
    /// `beaconRouteFromProfile` (`src/app/discover.tsx:44`).
    static func beaconHandle(for profile: UniversalSearchProfileDTO) -> String {
        let href = profile.href ?? ""
        if href.hasPrefix("/@") {
            let handle = href.dropFirst(2).prefix { $0 != "/" && $0 != "?" && $0 != "#" }
            if !handle.isEmpty { return String(handle) }
        }
        if href.hasPrefix("/persona/") {
            let handle = href.dropFirst("/persona/".count).prefix { $0 != "/" && $0 != "?" && $0 != "#" }
            if !handle.isEmpty { return String(handle) }
        }
        let fromSubtitle = (profile.subtitle ?? "").hasPrefix("@")
            ? String((profile.subtitle ?? "").dropFirst())
            : (profile.subtitle ?? "")
        if !fromSubtitle.isEmpty { return fromSubtitle }
        return profile.id
    }
}

private extension String {
    /// `nil` when the string is empty or whitespace-only.
    var nonEmpty: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
