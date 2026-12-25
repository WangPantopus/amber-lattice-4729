//
//  GigSearchViewModel.swift
//  Pantopus
//
//  Backs the Gig Search surface (P4.4). Debounces the query 250ms, then
//  hits `GET /api/gigs?search=&category=` (`GigsEndpoints.search`), page
//  after page as the list is scrolled. Category chips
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

    /// An answer is on its way; the tasks found last stay up until it comes.
    private var isReading = false
    /// More tasks after the pages read so far, the next one being read, and that it couldn't be.
    private(set) var hasMore = false
    private(set) var isLoadingMore = false
    private(set) var moreFailed = false
    private var nextOffset = 0
    private static let pageSize = 20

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
        return isReading
    }

    /// "Try again" under a search that couldn't be read; nil while there is nothing to try again.
    var tryAgain: (@MainActor () -> Void)? {
        guard case .error = state else { return nil }
        return { [weak self] in Task { await self?.search() } }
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
            isReading = false
            hasMore = false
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
        startReading()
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
        startReading()
        await read(trimmed)
    }

    /// Grey rows only where no tasks are shown yet.
    private func startReading() {
        isReading = true
        hasMore = false
        if results.isEmpty { state = .loading }
    }

    /// The next page of the same search, as the last task found comes into view.
    func loadMore() async {
        guard hasMore, !isLoadingMore, !isLoading, !isBlank else { return }
        let read = latestRead, offset = nextOffset
        isLoadingMore = true
        moreFailed = false
        defer { isLoadingMore = false }
        do {
            let page: GigsListResponse = try await api.request(wordsEndpoint(offset: offset))
            guard read == latestRead else { return }
            let known = Set(results.map(\.id))
            state = .loaded(results + page.gigs.map(GigsFeedViewModel.project).filter { !known.contains($0.id) })
            hasMore = page.hasMorePages(offset: offset, limit: Self.pageSize) && !page.gigs.isEmpty
            nextOffset = offset + page.gigs.count
        } catch {
            guard read == latestRead else { return }
            moreFailed = true
        }
    }

    private func wordsEndpoint(offset: Int) -> Endpoint {
        GigsEndpoints.search(
            query.trimmingCharacters(in: .whitespacesAndNewlines),
            category: activeCategory.rawValue,
            near: point,
            limit: Self.pageSize,
            offset: offset
        )
    }

    /// Where the feed looks from: what the phone already knows, never asked for.
    private var point: UserCoordinate? {
        if let latitude, let longitude { return UserCoordinate(latitude: latitude, longitude: longitude, accuracyMeters: 0) }
        return location.cachedCoordinate()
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
        moreFailed = false
        do {
            // Words are looked for everywhere; the newest are the ones near you.
            let response: GigsListResponse = try await api.request(
                words.isEmpty ? GigsEndpoints.list(
                    category: category.rawValue,
                    latitude: point?.latitude,
                    longitude: point?.longitude,
                    radiusMiles: latitude == nil && point != nil ? Self.nearMiles : radiusMiles,
                    limit: Self.pageSize
                ) : wordsEndpoint(offset: 0)
            )
            guard read == latestRead else { return }
            searchFailed = false
            isReading = false
            let rows = response.gigs.map(GigsFeedViewModel.project)
            if words.isEmpty {
                newest[category] = rows
                newestAreNear = point != nil
            } else {
                hasMore = response.hasMorePages(offset: 0, limit: Self.pageSize)
                nextOffset = response.gigs.count
            }
            state = rows.isEmpty ? .empty : .loaded(rows)
        } catch {
            guard read == latestRead, isLoading else { return }
            let message = (error as? APIError)?.errorDescription ?? "Couldn't search gigs."
            searchFailed = !ScreenStore.isRefusal(error)
            isReading = false
            state = .error(message: message)
        }
    }
}
