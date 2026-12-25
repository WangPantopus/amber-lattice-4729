//
//  ReinventedPulseSuggest.swift
//  Pantopus
//
//  Unified 5-type autocomplete for the reinvented Pulse search lens (`POST /api/reinvented/suggest`):
//  places & addresses, nearby businesses, posts & moments in view, upcoming plans, and people —
//  plus starter chips and per-account persisted recent asks.
//

import CoreLocation
import MapKit
import Observation
import SwiftUI

struct PulseSuggestBody: Encodable {
    let q: String
    let south: Double?
    let west: Double?
    let north: Double?
    let east: Double?
    let time: String
}

struct PulseSuggestStarter: Decodable, Identifiable, Equatable {
    let id: String
    let label: String
    let query: String
    let icon: String
}

struct PulseSuggestBusiness: Decodable, Identifiable, Equatable {
    let id: String
    let kind: String
    let title: String
    let subtitle: String?
    let category: String?
    let lat: Double?
    let lng: Double?
    let distanceM: Double?
    let servesArea: Bool?
    let openNow: Bool?
    let onPantopus: Bool?
    let verified: Bool?
    let businessUserId: String?
    let username: String?
    let listingId: String?

    private enum CodingKeys: String, CodingKey {
        case id, kind, title, subtitle, category, lat, lng, verified, username
        case distanceM = "distance_m"
        case servesArea = "serves_area"
        case openNow = "open_now"
        case onPantopus = "on_pantopus"
        case businessUserId = "business_user_id"
        case listingId = "listing_id"
    }
}

struct PulseSuggestPost: Decodable, Identifiable, Equatable {
    let id: String
    let kind: String
    let title: String
    let subtitle: String?
    let authorName: String?
    let lat: Double?
    let lng: Double?
    let outsideTime: Bool?

    private enum CodingKeys: String, CodingKey {
        case id, kind, title, subtitle, lat, lng
        case authorName = "author_name"
        case outsideTime = "outside_time"
    }
}

struct PulseSuggestPlan: Decodable, Identifiable, Equatable {
    let id: String
    let kind: String
    let title: String
    let subtitle: String?
    let lat: Double?
    let lng: Double?
    let placeName: String?

    private enum CodingKeys: String, CodingKey {
        case id, kind, title, subtitle, lat, lng
        case placeName = "place_name"
    }
}

struct PulseSuggestPerson: Decodable, Identifiable, Equatable {
    let id: String
    let kind: String
    let title: String
    let subtitle: String?
    let username: String
}

struct PulseSuggestResponse: Decodable {
    let intent: String
    let starters: [PulseSuggestStarter]
    let businesses: [PulseSuggestBusiness]
    let posts: [PulseSuggestPost]
    let plans: [PulseSuggestPlan]
    let people: [PulseSuggestPerson]

    private enum CodingKeys: String, CodingKey {
        case intent, starters, businesses, posts, plans, people
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        intent = (try? c.decodeIfPresent(String.self, forKey: .intent)) ?? "search"
        starters = (try? c.decodeIfPresent(LossyList<PulseSuggestStarter>.self, forKey: .starters))?.items ?? []
        businesses = (try? c.decodeIfPresent(LossyList<PulseSuggestBusiness>.self, forKey: .businesses))?.items ?? []
        posts = (try? c.decodeIfPresent(LossyList<PulseSuggestPost>.self, forKey: .posts))?.items ?? []
        plans = (try? c.decodeIfPresent(LossyList<PulseSuggestPlan>.self, forKey: .plans))?.items ?? []
        people = (try? c.decodeIfPresent(LossyList<PulseSuggestPerson>.self, forKey: .people))?.items ?? []
    }

    var isQuestionIntent: Bool {
        ["overview", "weekend", "tonight", "question"].contains(intent)
    }

    var hasResults: Bool {
        !businesses.isEmpty || !posts.isEmpty || !plans.isEmpty || !people.isEmpty
    }
}

private extension ReinventedEndpoints {
    static func pulseSuggest(_ body: PulseSuggestBody) -> Endpoint {
        Endpoint(method: .post, path: "/api/reinvented/suggest", body: body)
    }
}

/// Actions triggered by tapping rows in the unified Pulse lens dropdown.
struct ReinventedPulseLensPickers {
    var onPickBusiness: ((PulseSuggestBusiness) -> Void)?
    var onPickPost: ((PulseSuggestPost) -> Void)?
    var onPickPlan: ((PulseSuggestPlan) -> Void)?
    var onPickPerson: ((PulseSuggestPerson) -> Void)?
}

@Observable
@MainActor
final class ReinventedPulseSuggestModel {
    static let defaultStarters: [PulseSuggestStarter] = [
        PulseSuggestStarter(id: "whats-around", label: "What's around", query: "What's around", icon: "sparkles"),
        PulseSuggestStarter(id: "this-weekend", label: "This weekend", query: "What's happening this weekend?", icon: "calendar"),
        PulseSuggestStarter(id: "food-coffee", label: "Food & coffee", query: "Best coffee and food nearby", icon: "coffee"),
        PulseSuggestStarter(id: "lost-found", label: "Lost and found", query: "Lost and found", icon: "search")
    ]

    /// What is typed in the search.
    var text = ""
    private(set) var result: PulseSuggestResponse?
    private(set) var loading = false
    /// Why the words typed last found nothing: the read failed.
    private(set) var problem: String?
    private(set) var recents: [String] = []
    @ObservationIgnored private var task: Task<Void, Never>?
    @ObservationIgnored private var activeQuery = ""
    /// What was asked last, for "Retry".
    @ObservationIgnored private var asked: PulseSuggestBody?

    private static let recentsKeyPrefix = "pantopus.pulse.recentAsks."
    private static let maxRecents = 4

    init() {
        loadRecents()
    }

    private var storageKey: String {
        let acct: String? = if case let .signedIn(user) = AuthManager.shared.state { user.id } else { nil }
        return Self.recentsKeyPrefix + (acct ?? "guest")
    }

    func loadRecents() {
        recents = UserDefaults.standard.stringArray(forKey: storageKey) ?? []
    }

    func recordRecent(_ query: String) {
        let clean = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.count >= 2 else { return }
        var list = recents.filter { $0.caseInsensitiveCompare(clean) != .orderedSame }
        list.insert(clean, at: 0)
        recents = Array(list.prefix(Self.maxRecents))
        UserDefaults.standard.set(recents, forKey: storageKey)
    }

    func clearRecents() {
        recents = []
        UserDefaults.standard.removeObject(forKey: storageKey)
    }

    /// The account signed out (or another signed in): what was asked here isn't left on this phone.
    static func signedOut(defaults: UserDefaults = .standard) {
        for key in defaults.dictionaryRepresentation().keys where key.hasPrefix(recentsKeyPrefix) {
            defaults.removeObject(forKey: key)
        }
    }

    func update(query: String, region: MKCoordinateRegion?, time: String) {
        let q = String(query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(100))
        activeQuery = q
        task?.cancel()
        problem = nil
        guard q.count >= 2 else {
            result = nil
            loading = false
            return
        }
        let box = region.map { ReinventedMapBox($0) }
        ask(PulseSuggestBody(
            q: q,
            south: box?.south,
            west: box?.west,
            north: box?.north,
            east: box?.east,
            time: time
        ))
    }

    func searchAgain() {
        if let asked { ask(asked) }
    }

    private func ask(_ body: PulseSuggestBody) {
        let q = body.q
        asked = body
        problem = nil
        loading = true
        task = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(180))
            guard !Task.isCancelled, let self, activeQuery == q else { return }
            do {
                let res: PulseSuggestResponse = try await APIClient.shared.request(ReinventedEndpoints.pulseSuggest(body))
                guard !Task.isCancelled, activeQuery == q else { return }
                result = res
            } catch {
                guard !Task.isCancelled, activeQuery == q else { return }
                // The last words' finds aren't these words'.
                result = nil
                problem = SearchFailure.words(for: error)
            }
            if activeQuery == q { loading = false }
        }
    }

    func reset() {
        task?.cancel()
        activeQuery = ""
        result = nil
        problem = nil
        loading = false
    }
}

extension ReinventedPulseView {
    /// Opens a Moment by id (from a unified autocomplete row or grounded Ask-the-Map citation).
    func openLinkedMoment(_ id: String) {
        Task {
            let linked = await ReinventedLinkedMoment.read(id)
            if let moment = linked.moment { open(moment, alone: true) } else { linkNote = linked.note }
        }
    }

    /// A face or a name in the list: the person's profile on the Pulse tab's stack (by its link without one), a
    /// business's page by its link, as today's Pulse opens them (`PulseTabRoot.openAuthor`).
    func openAuthor(_ link: PulseAuthorLink) {
        switch link {
        case let .person(userId):
            if let onRoute { onRoute(.publicProfile(userId: userId)) } else { DeepLinkRouter.shared.handle(path: "/u/\(userId)") }
        case let .business(businessId):
            DeepLinkRouter.shared.handle(path: "/business/\(businessId)")
        }
    }

    var lensPickers: ReinventedPulseLensPickers {
        ReinventedPulseLensPickers(
            onPickBusiness: { biz in
                if let bizId = biz.businessUserId {
                    DeepLinkRouter.shared.handle(path: "/business/\(bizId)")
                } else if let listingId = biz.listingId {
                    Self.openListing(listingId, lat: biz.lat, lng: biz.lng)
                } else if let lat = biz.lat, let lng = biz.lng {
                    placePicker?(biz.title, CLLocationCoordinate2D(latitude: lat, longitude: lng), true)
                }
            },
            onPickPost: { post in
                if post.kind == "moment" { openLinkedMoment(post.id) } else { openPost(post.id) }
            },
            onPickPlan: { plan in
                DeepLinkRouter.shared.handle(path: "/plans/\(plan.id)")
            },
            onPickPerson: { person in
                openAuthor(.person(userId: person.id))
            }
        )
    }

    func openAskCitation(_ citation: PulseAskCitation) {
        switch citation.kind {
        case "post":
            openPost(citation.id)
        case "moment":
            openLinkedMoment(citation.id)
        case "plan":
            DeepLinkRouter.shared.handle(path: "/plans/\(citation.id)")
        case "business", "listing":
            if let bizId = citation.businessUserId {
                DeepLinkRouter.shared.handle(path: "/business/\(bizId)")
            } else if let listingId = citation.listingId {
                Self.openListing(listingId, lat: citation.lat, lng: citation.lng)
            } else if let lat = citation.lat, let lng = citation.lng {
                placePicker?(citation.title, CLLocationCoordinate2D(latitude: lat, longitude: lng), true)
            }
        default:
            break
        }
    }

    /// A listing's card, on the business map: the one address it has on every app (`DeepLinkRouter`, `discover`).
    private static func openListing(_ id: String, lat: Double?, lng: Double?) {
        var link = URLComponents()
        link.path = "/app/discover"
        link.queryItems = [URLQueryItem(name: "view", value: "map"), URLQueryItem(name: "place", value: id)]
        if let lat, let lng { link.queryItems?.append(URLQueryItem(name: "at", value: "\(lat),\(lng)")) }
        if let path = link.string { DeepLinkRouter.shared.handle(path: path) }
    }

    /// "Show 3 earlier matches in All time": the map turns to All time and is asked the same words there.
    func switchAskToAllTime() {
        guard let words = map.ask.lit?.q else { return }
        map.pick(time: "all")
        map.ask.ask(words, on: map)
    }
}
