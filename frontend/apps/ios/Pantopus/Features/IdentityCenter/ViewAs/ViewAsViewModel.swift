//
//  ViewAsViewModel.swift
//  Pantopus
//
//  B5.2 (A18.5) / P1-F — backs the "View as" identity preview: render YOUR
//  profile as a chosen `ViewerAudience` would see it.
//
//  The production path resolves the preview live from
//  `GET /api/identity-center/view-as` (route `identityCenter.js:489`), which
//  performs the per-field privacy resolution server-side and returns the
//  `visible` profile + the `hidden` field keys. The view-model maps that onto
//  the design's disclosure ladder (location / member-since / rating / mutuals
//  / contact) plus the banner, badges, and note. Fields the backend doesn't
//  surface degrade to `.hidden`. A failed fetch shows an error with Try
//  again — never the sample render, whose person isn't the user.
//
//  Previews / snapshots / tests still drive the deterministic
//  `ViewAsSampleData` matrix via `init(selected:startLoaded:)`.
//

import Foundation
import Observation

@Observable
@MainActor
public final class ViewAsViewModel {
    public private(set) var state: ViewAsState
    public private(set) var selected: ViewerAudience
    /// What each audience sees, as far as it has been read: all of them once `loadOthers()` ran.
    private(set) var previews: [ViewerAudience: ViewAsState] = [:]
    /// The person tapped an audience; until then the one marked is only the starting one.
    private(set) var hasPicked = false
    /// No Beacon, so nobody follows it.
    private(set) var hasNoBeacon = false
    /// The page shows the previews beside each other (`ViewAsPreviewsBeside`). There a pick only marks one that is
    /// up already.
    var showsOthers = false

    private let api: APIClient
    private let isLive: Bool

    /// Production initializer — live privacy resolution. Public-safe: no
    /// `APIClient` parameter (the client is module-internal).
    public convenience init() {
        self.init(api: .shared)
    }

    /// Designated live initializer. `api` injectable for tests.
    init(api: APIClient, selected: ViewerAudience = .connection) {
        self.api = api
        self.selected = selected
        isLive = true
        state = .loading
    }

    /// Sample/preview path. `startLoaded` seeds straight into `.loaded` from
    /// the local privacy matrix; the live screen leaves it false.
    public init(selected: ViewerAudience, startLoaded: Bool = false) {
        api = .shared
        self.selected = selected
        isLive = false
        state = startLoaded ? Self.sample(selected) : .loading
        if startLoaded { previews[selected] = state }
    }

    /// Resolve the initial render.
    public func load() async {
        if isLive {
            await fetchLive(showLoading: true)
        } else {
            resolveSample()
        }
    }

    /// Switch the previewed audience and re-resolve the render.
    public func select(_ viewer: ViewerAudience) {
        guard viewer != selected else { return }
        selected = viewer
        hasPicked = true
        if showsOthers, let shown = previews[viewer], case .loaded = shown {
            state = shown
        } else if isLive {
            Task { @MainActor in await fetchLive(showLoading: false) }
        } else if case .loaded = state {
            resolveSample()
        }
    }

    // MARK: - Sample path

    private func resolveSample() {
        state = Self.sample(selected)
        previews[selected] = state
    }

    private static func sample(_ audience: ViewerAudience) -> ViewAsState {
        .loaded(ViewAsLoaded(selected: audience, render: ViewAsSampleData.render(for: audience)))
    }

    // MARK: - Side by side (big screens)

    /// The previews shown beside each other. The Beacon's joins once it is known that the person has
    /// one, or when they pick it: last, so none of the others moves.
    var audiencesBeside: [ViewerAudience] {
        let showsBeacon = selected == .personaAudience || (previews[.personaAudience] != nil && !hasNoBeacon)
        return ViewerAudience.allCases.filter { $0 != .personaAudience } + (showsBeacon ? [.personaAudience] : [])
    }

    /// The chosen preview couldn't be read and there is no other: the page says so once.
    var nothingLoaded: Bool {
        guard case .failed = state else { return false }
        return !previews.values.contains { if case .loaded = $0 { true } else { false } }
    }

    /// The line above "Manage privacy": the chosen preview's, else any that loaded.
    var footerText: String? {
        for audience in [selected] + ViewerAudience.allCases {
            if case let .loaded(loaded) = previews[audience] { return loaded.render.footerText }
        }
        return nil
    }

    /// Reads what every other audience sees, again each time the page comes back: the privacy settings may have
    /// changed. A preview already shown stays up until its new one arrives, never past a
    /// read that failed: it may say something that is no longer true.
    func loadOthers() async {
        for audience in ViewerAudience.allCases where audience != selected {
            if case .failed = previews[audience] { previews[audience] = .loading }
        }
        await withTaskGroup(of: Void.self) { group in
            for audience in ViewerAudience.allCases where audience != selected {
                group.addTask { await self.refresh(audience) }
            }
        }
    }

    /// Try again when none of them could be read.
    func reloadAll() async {
        previews[selected] = .loading
        async let chosen: Void = load()
        await loadOthers()
        await chosen
    }

    /// Try again on one preview.
    func reload(_ audience: ViewerAudience) async {
        previews[audience] = .loading
        await refresh(audience)
    }

    private func refresh(_ audience: ViewerAudience) async {
        guard isLive else {
            previews[audience] = Self.sample(audience)
            return
        }
        await read(audience)
    }

    // MARK: - Live path

    private func fetchLive(showLoading: Bool) async {
        if showLoading { state = .loading }
        await read(selected)
    }

    /// Reads one audience's preview and shows it; the posts it sees join it when they are read, so it never waits for
    /// them. Nothing changes when the page went away meanwhile.
    private func read(_ audience: ViewerAudience) async {
        let params = Self.backendParams(for: audience)
        do {
            async let posts = seenPosts(by: audience)
            let response: ViewAsResponse = try await api.request(
                IdentityCenterEndpoints.viewAs(surface: params.surface, viewer: params.viewer)
            )
            var render = Self.makeRender(from: response, audience: audience)
            // Read before: they stay until the new ones are in.
            if case let .loaded(shown) = previews[audience] { render.posts = shown.render.posts }
            show(render, for: audience)
            if audience == .personaAudience { hasNoBeacon = false }
            let seen = await posts
            // Only onto this answer: a newer one brings its own.
            guard !Task.isCancelled, case let .loaded(shown) = previews[audience], shown.render == render else { return }
            render.posts = seen
            show(render, for: audience)
        } catch {
            if Task.isCancelled { return }
            if audience == .personaAudience, case APIError.notFound = error { hasNoBeacon = true }
            // Never the sample render: its person ("Dana Okafor", ID verified)
            // would read as the user's own profile.
            show(.failed, for: audience)
        }
    }

    private func show(_ render: ViewAsRender, for audience: ViewerAudience) {
        show(.loaded(ViewAsLoaded(selected: audience, render: render)), for: audience)
    }

    private func show(_ answer: ViewAsState, for audience: ViewerAudience) {
        previews[audience] = answer
        // An answer for an audience no longer chosen isn't shown under the one that is.
        if audience == selected { state = answer }
    }

    /// The posts this audience sees, read as the profile's own Preview as reads them: by the rule a real visitor gets.
    /// The answer above has counts too, but they take Moments, plans and ended posts for hidden ones and go by an older
    /// rule. Nil, and no row, for an audience that read doesn't know, and when it can't be read.
    private func seenPosts(by audience: ViewerAudience) async -> ViewAsPosts? {
        // A folded Duo asks too and draws nothing: once it opens, the card that is up has its row (`loadOthers` reads
        // only the others). Other phones ask nothing.
        guard WideLayout.mayBeBigScreen else { return nil }
        let seenAs: ProfileAudience
        switch audience {
        case .public: return .afterSignIn
        case .neighbor, .gigParticipant: seenAs = .neighbors
        case .connection: seenAs = .connections
        case .household, .personaAudience: return nil
        }
        guard case let .signedIn(user) = AuthManager.shared.state else { return nil }
        let answer = try? await api.request(
            PostsEndpoints.userPosts(userId: user.id, limit: 20, previewAs: seenAs.oldAudience),
            as: FeedResponse.self
        )
        return answer.flatMap { ViewAsPosts($0) }
    }

    /// Map the iOS audience onto the backend `surface` + `viewer` query.
    static func backendParams(for audience: ViewerAudience) -> (surface: String, viewer: String) {
        switch audience {
        case .public: ("local", "public")
        case .personaAudience: ("persona", "persona_audience_member")
        case .neighbor: ("local", "neighbor")
        case .gigParticipant: ("local", "gig_participant")
        case .household: ("local", "household_member")
        case .connection: ("local", "connection")
        }
    }

    // MARK: - Mapping (pure — unit-test surface)

    /// Project the privacy-resolved response onto the design render. Optional
    /// `visible` fields degrade to `.hidden` so a sparse payload never crashes.
    static func makeRender(from response: ViewAsResponse, audience: ViewerAudience) -> ViewAsRender {
        let visible = response.visible
        let hidden = Set((response.hidden ?? []).map { $0.lowercased() })
        let context = response.context
        let fields = [
            locationField(visible?.locality, hidden: hidden),
            ViewAsField(id: "memberSince", icon: .calendar, label: "Member since", disclosure: .hidden),
            ratingField(visible?.stats),
            mutualsField(context, hidden: hidden),
            contactField(visible?.viewer, hidden: hidden)
        ]
        let hiddenCount = fields.filter(\.disclosure.isHidden).count
        let tone: ViewAsTone = hiddenCount >= 3 ? .restricted : .info
        let label = response.viewerLabel ?? audience.label
        let name = visible?.displayName ?? "You"
        var render = ViewAsRender(
            viewer: audience,
            banner: ViewAsBanner(
                icon: bannerIcon(for: audience),
                viewerLabel: label,
                subtitle: response.canOpen == false ? "They can't open your profile"
                    : tone == .restricted ? "Most details are hidden" : "This is what they see",
                tone: tone
            ),
            head: ViewAsHead(
                name: name,
                handle: visible?.handle.map { "@\($0)" },
                initials: initials(from: name),
                avatarTone: audience == .public ? .masked : .personal,
                identity: .personal,
                verified: visible?.badges?.contains("verified_resident") ?? false
            ),
            badges: badges(from: visible?.badges ?? []),
            fields: fields,
            note: ViewAsContextNote(
                icon: tone == .restricted ? .eyeOff : .users,
                text: response.canOpen == false ? "Your privacy settings keep your whole profile from them."
                    : noteText(tone: tone, label: label),
                tone: tone
            ),
            footerText: "Resolved live from your privacy settings."
        )
        render.head.photo = visible?.avatarUrl.flatMap(URL.init(string:))
        return render
    }

    // MARK: - Field mappers

    private static func locationField(
        _ locality: ViewAsResponse.ViewAsVisibleProfile.Locality?,
        hidden: Set<String>
    ) -> ViewAsField {
        let disclosure: ViewAsFieldDisclosure
        // The whole name: the list also has "localProfile" for almost everyone, which says nothing about the city.
        if hidden.contains("locality") {
            disclosure = .hidden
        } else if let neighborhood = locality?.neighborhood, !neighborhood.isEmpty {
            disclosure = .visible(neighborhood)
        } else if let city = locality?.city, !city.isEmpty {
            let state = locality?.state.map { ", \($0)" } ?? ""
            disclosure = .coarse("\(city)\(state)")
        } else {
            disclosure = .hidden
        }
        return ViewAsField(id: "location", icon: .mapPin, label: "Location", disclosure: disclosure)
    }

    private static func ratingField(_ stats: ViewAsResponse.ViewAsVisibleProfile.Stats?) -> ViewAsField {
        let disclosure: ViewAsFieldDisclosure = if let reviews = stats?.reviews, reviews > 0 {
            .visible("\(reviews) review\(reviews == 1 ? "" : "s")")
        } else {
            .hidden
        }
        return ViewAsField(id: "rating", icon: .star, label: "Rating", disclosure: disclosure)
    }

    private static func mutualsField(_ context: ViewAsResponse.ViewAsContextDTO?, hidden: Set<String>) -> ViewAsField {
        let shared = (context?.isConnection == true || context?.isNeighbor == true)
            && !hidden.contains { $0.contains("mutual") || $0.contains("connection") }
        return ViewAsField(
            id: "mutuals",
            icon: .users,
            label: "Mutual connections",
            disclosure: shared ? .visible("Connections in common") : .hidden
        )
    }

    private static func contactField(
        _ viewer: ViewAsResponse.ViewAsVisibleProfile.ViewerRelationship?,
        hidden: Set<String>
    ) -> ViewAsField {
        // Writing to them, not their number: "phone" is in the list for everyone.
        let canContact = viewer?.canMessage == true && !hidden.contains("contact")
        return ViewAsField(
            id: "contact",
            icon: .phone,
            label: "Contact",
            disclosure: canContact ? .visible("Available on request") : .hidden
        )
    }

    // MARK: - Render helpers

    private static func badges(from keys: [String]) -> [ViewAsBadge] {
        let set = Set(keys)
        return [
            ViewAsBadge(
                id: "resident",
                icon: set.contains("verified_resident") ? .badgeCheck : .lock,
                label: "Verified home",
                isOn: set.contains("verified_resident")
            ),
            ViewAsBadge(
                id: "id",
                icon: set.contains("id_verified") ? .badgeCheck : .lock,
                label: "ID verified",
                isOn: set.contains("id_verified")
            ),
            ViewAsBadge(
                id: "phone",
                icon: set.contains("phone_verified") ? .phone : .lock,
                label: "Phone verified",
                isOn: set.contains("phone_verified")
            )
        ]
    }

    private static func bannerIcon(for audience: ViewerAudience) -> PantopusIcon {
        switch audience {
        case .public: .globe
        case .personaAudience: .megaphone
        case .neighbor: .mapPin
        case .gigParticipant: .briefcase
        case .household: .home
        case .connection: .userCheck
        }
    }

    private static func noteText(tone: ViewAsTone, label: String) -> String {
        tone == .restricted
            ? "Most details stay private to \(label.lowercased())."
            : "\(label) sees your shared local profile and approximate area."
    }

    private static func initials(from name: String) -> String {
        let parts = name.split(separator: " ").prefix(2)
        let letters = parts.compactMap { $0.first.map(String.init) }.joined()
        return letters.isEmpty ? "?" : letters.uppercased()
    }
}
