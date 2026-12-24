//
//  GigSearchViewModel.swift
//  Pantopus
//
//  Backs the Gig Search surface (P4.4). Debounces the query 250ms, then
//  hits `GET /api/gigs?search=&category=` — the backend does a
//  case-insensitive substring match on title + body. Category chips
//  narrow the same query. Rows are projected via
//  `GigsFeedViewModel.project` so search results render identically to
//  the feed. On a big screen the page opens on the newest tasks near you
//  (`listNewest()`) under what was searched for lately, not on nothing; a
//  phone's waits for a word.
//

import Foundation
import Observation

/// Render state for the Gig Search surface. `idle` (empty query) maps to
/// the shell's "recent" phase; `loading` to the typing-shimmer; `empty`
/// and `error` both surface through the shell's empty phase with
/// different copy (the shell has no separate error slot — the user
/// recovers by changing the query, per its design).
public enum GigSearchState: Sendable {
    case idle
    case loading
    case loaded([GigCardContent])
    case empty
    case error(message: String)
}

/// Gig Search view-model.
@Observable
@MainActor
public final class GigSearchViewModel {
    /// Current render state.
    public private(set) var state: GigSearchState = .idle

    /// Live search text — bound to the shell's field.
    public var query: String = ""

    /// Active category chip. `all` is the no-filter sentinel.
    public private(set) var activeCategory: GigsCategory = .all

    /// The last search couldn't be read (not one that was refused), so having no results says nothing about the task
    /// open beside them.
    private(set) var searchFailed = false

    private let api: APIClient
    private let latitude: Double?
    private let longitude: Double?
    private let radiusMiles: Double?
    private let location: any LocationProviding
    private var searchTask: Task<Void, Never>?
    /// The newest tasks show while no word is typed: the view asks for it on a big screen.
    private(set) var listsNewest = false
    /// The newest shown are the ones near you: the device knew where that is.
    private(set) var newestAreNear = false
    /// How far "near you" reaches.
    private static let nearMiles: Double = 25
    /// What was newest in each category when last read, so clearing the field shows it at once.
    @ObservationIgnored private var newest: [GigsCategory: [GigCardContent]] = [:]
    /// The newest read: the answer to an older one is dropped.
    @ObservationIgnored private var latestRead = 0
    /// Kept on a big screen's device only (`UniversalSearchRecents`), so a phone's is always empty.
    @ObservationIgnored private let recents = UniversalSearchRecents(of: .tasks)
    /// What was searched for lately, newest first.
    private(set) var recentSearches: [String]

    init(
        api: APIClient = .shared,
        latitude: Double? = nil,
        longitude: Double? = nil,
        radiusMiles: Double? = nil,
        location: (any LocationProviding)? = nil
    ) {
        self.api = api
        self.latitude = latitude
        self.longitude = longitude
        self.radiusMiles = radiusMiles
        // Not the parameter's default: Xcode 16.4's compiler crashes on `GigSearchView`'s own default, this model, with it.
        self.location = location ?? DeviceLocationProvider.shared
        recentSearches = recents.load()
    }

    // MARK: - Shell projections

    /// No word typed yet.
    var isBlank: Bool {
        query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Drives the shell's typing-shimmer.
    public var isLoading: Bool {
        if case .loading = state { return true }
        return false
    }

    /// Rows handed to the shell's results phase.
    public var results: [GigCardContent] {
        if case let .loaded(rows) = state { return rows }
        return []
    }

    /// Empty-phase payload — error copy when the last fetch failed,
    /// otherwise the no-matches copy.
    public var emptyStateContent: EmptyStateContent {
        if case let .error(message) = state {
            return EmptyStateContent(
                icon: .alertCircle,
                headline: "Couldn't search",
                subcopy: message
            )
        }
        return EmptyStateContent(
            icon: .search,
            headline: "No matches",
            subcopy: "Try a different keyword or category."
        )
    }

    // MARK: - Intent

    /// Debounced search kicked on every query keystroke. An empty query
    /// returns to `idle` (recent phase) and cancels any in-flight fetch.
    public func scheduleSearch() {
        searchTask?.cancel()
        latestRead += 1
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            guard listsNewest else {
                state = .idle
                return
            }
            if let rows = newest[activeCategory] {
                state = rows.isEmpty ? .empty : .loaded(rows)
            } else {
                searchTask = Task { [weak self] in await self?.search() }
            }
            return
        }
        state = .loading
        searchTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 250_000_000)
            guard !Task.isCancelled else { return }
            await self?.search()
        }
    }

    /// Chip tap. Re-issues the search immediately when there's an active
    /// query; otherwise just records the filter for the next keystroke.
    public func selectCategory(_ category: GigsCategory) async {
        guard category != activeCategory else { return }
        searchTask?.cancel()
        activeCategory = category
        guard !isBlank || listsNewest else { return }
        await search()
    }

    /// A big screen's page before a word is typed: the newest open tasks of the chosen category, near you where the
    /// device knows where that is. Read once; a phone never asks for them.
    func listNewest() async {
        guard !listsNewest else { return }
        listsNewest = true
        guard isBlank else { return }
        await search()
    }

    /// Immediate (non-debounced) fetch for the current query + category.
    /// The view drives the debounced `scheduleSearch()`; this is the seam
    /// tests exercise directly.
    public func search() async {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || listsNewest else {
            state = .idle
            return
        }
        state = .loading
        await read(trimmed)
    }

    /// One of the recent searches, made again at once.
    func search(for words: String) async {
        searchTask?.cancel()
        query = words
        await search()
    }

    /// The words are kept once a search was meant: Return was pressed, or a task it found was opened.
    func keepSearch() {
        guard query.trimmingCharacters(in: .whitespacesAndNewlines).count > 1 else { return }
        recents.record(query)
        recentSearches = recents.load()
    }

    func removeRecentSearch(_ words: String) {
        recents.remove(words)
        recentSearches = recents.load()
    }

    func clearRecentSearches() {
        recents.clear()
        recentSearches = []
    }

    /// The task open beside the results changed: the same search again, returning once it is read. The results stay up
    /// until then, and when it can't be read.
    func searchAgain() async {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || listsNewest else { return }
        searchTask?.cancel()
        await read(trimmed)
    }

    private func read(_ words: String) async {
        latestRead += 1
        let read = latestRead
        let category = activeCategory
        // A word is looked for everywhere, as it always was; the newest are the ones near you.
        let near = words.isEmpty && latitude == nil ? location.cachedCoordinate() : nil
        do {
            let response: GigsListResponse = try await api.request(
                GigsEndpoints.list(
                    category: category.rawValue,
                    latitude: near?.latitude ?? latitude,
                    longitude: near?.longitude ?? longitude,
                    radiusMiles: near == nil ? radiusMiles : Self.nearMiles,
                    search: words,
                    limit: 20
                )
            )
            guard read == latestRead else { return }
            searchFailed = false
            let rows = response.gigs.map(GigsFeedViewModel.project)
            if words.isEmpty {
                newest[category] = rows
                newestAreNear = near != nil || latitude != nil
            }
            state = rows.isEmpty ? .empty : .loaded(rows)
        } catch {
            guard read == latestRead, isLoading else { return }
            let message = (error as? APIError)?.errorDescription ?? "Couldn't search gigs."
            searchFailed = !ScreenStore.isRefusal(error)
            state = .error(message: message)
        }
    }
}
