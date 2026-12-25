//
//  UniversalSearchViewModel.swift
//  Pantopus
//
//  S2 — Universal search across five backend surfaces, and what people sell
//  nearby (`UniversalSearchViewModel+Items`). Mirrors RN
//  `src/app/discover.tsx:93-294`:
//
//  • query is debounced 300ms and the in-flight fetch is cancelled on
//    every keystroke,
//  • a query shorter than 2 characters returns to the idle prompt and
//    issues no request (the backend 400s below 2 characters anyway),
//  • the "All" tab fans out to all five sources concurrently with
//    `limit=5` and each source fails independently (RN uses
//    `Promise.allSettled`); a single-kind tab hits one source with
//    `limit=20`.
//
//  The Beacons source (`GET /api/identity/search`) sits behind the
//  Identity Firewall feature gate in `backend/app.js:357`. A 404 there
//  means "not mounted on this deployment", which must not blank the
//  screen — it is reported as `unavailable`, not as a failure.
//

import Foundation
import Observation

/// Render state for the universal-search surface.
public enum UniversalSearchState: Sendable, Equatable {
    /// No query yet (or under the 2-character threshold) — RN's
    /// "Search Pantopus" prompt.
    case idle
    /// A fetch is in flight.
    case loading
    /// At least one section came back with rows.
    case loaded([UniversalSearchSection])
    /// Every source answered, none matched.
    case empty
    /// Every source failed (or the only source on a single-kind tab did).
    case error(message: String)
}

/// Universal-search view-model.
@Observable
@MainActor
public final class UniversalSearchViewModel {
    /// Minimum characters before a request is issued. The backend
    /// handlers reject anything shorter with a 400.
    public static let minimumQueryLength = 2

    /// Debounce window before the query is committed, in nanoseconds.
    /// Matches RN `src/app/discover.tsx:270`.
    private static let debounceNanoseconds: UInt64 = 300_000_000

    /// Per-source cap on the "All" tab, matching RN's `limit: 5`.
    private static let fanOutLimit = 5

    /// Per-source cap on a single-kind tab, matching RN's `limit: 20`.
    private static let singleTabLimit = 20

    /// Current render state.
    public private(set) var state: UniversalSearchState = .idle

    /// Live search text — bound to the field.
    public var query: String = ""

    /// Active tab chip.
    public private(set) var activeTab: UniversalSearchTab = .all

    /// What is on screen answers the words before; the answer to these is on its way.
    public private(set) var awaitsAnswer = false
    /// Some sources have answered the words, and others not yet.
    public private(set) var awaitsMore = false

    /// Sources that failed on the last "All" fan-out while others
    /// succeeded. Rendered as inline notices above the results so a
    /// partial outage is visible without hiding what did load.
    public private(set) var failedSources: [UniversalSearchKind] = []

    /// True when the last attempt to reach the Beacons source came back
    /// 404 — the Identity Firewall gate is off on this deployment.
    public private(set) var beaconsUnavailable: Bool = false

    /// What people sell nearby that matches (`UniversalSearchViewModel+Items`).
    var items = UniversalSearchItems()
    /// More items under the "Items" tab, after the pages read so far.
    var itemsHaveMore = false
    @ObservationIgnored var itemPageRead = 0
    /// The "Tasks" tab's next page (`UniversalSearchViewModel+Sources`); nil after the last one.
    var moreTasks: UniversalSearchTaskPage?

    /// The search `items` answered: another one's items, and its "Items" chip, are never shown for this one.
    @ObservationIgnored var itemsQuery: String?

    /// What this person searched for lately, shown on a big screen before anything is typed.
    var recentSearches: [String]
    @ObservationIgnored let recents = UniversalSearchRecents()

    let api: APIClient
    private var searchTask: Task<Void, Never>?

    /// - Parameter words: what was typed on the screen that opened the search ("Order, book & shop").
    init(api: APIClient = .shared, initialTab: UniversalSearchTab = .all, words: String = "") {
        self.api = api
        activeTab = initialTab
        recentSearches = recents.load()
        query = words
    }

    // MARK: - Derived view state

    /// Trimmed query — the value actually sent to the backend.
    public var trimmedQuery: String {
        query.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// "Type N more characters to search." — mirrors RN's
    /// `formatThresholdHint` (`src/utils/inputThreshold.ts`). `nil` once
    /// the threshold is met, and while the field is untouched.
    public var thresholdHint: String? {
        let count = trimmedQuery.count
        guard count > 0, count < Self.minimumQueryLength else { return nil }
        let remaining = Self.minimumQueryLength - count
        let unit = remaining == 1 ? "character" : "characters"
        return "Type \(remaining) more \(unit) to search."
    }

    /// The chips over the results: "Items" joins them while a search found some.
    public var tabs: [UniversalSearchTab] {
        UniversalSearchTab.launchCases + (activeTab == .items || !items.isEmpty ? [.items] : [])
    }

    /// Only the "All" tab renders section headers.
    public var showsSectionHeaders: Bool {
        activeTab == .all
    }

    // MARK: - Intent

    /// Debounced search kicked on every keystroke. Cancels the in-flight
    /// request first so a stale response can never overwrite a newer one.
    public func onQueryChanged() {
        searchTask?.cancel()
        guard trimmedQuery.count >= Self.minimumQueryLength else {
            resetToIdle()
            return
        }
        awaitAnswer()
        let snapshot = trimmedQuery
        let tab = activeTab
        // "All" and "Items" read the items again themselves; the other tabs never do.
        if tab != .all, tab != .items { dropItems(unlessFor: snapshot) }
        searchTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: Self.debounceNanoseconds)
            guard !Task.isCancelled else { return }
            await self?.performSearch(query: snapshot, tab: tab)
        }
    }

    /// Tab chip tap. Re-issues immediately (no debounce) when the query
    /// already clears the threshold, matching RN's `handleTabChange`.
    public func selectTab(_ tab: UniversalSearchTab) {
        guard tab != activeTab else { return }
        searchTask?.cancel()
        activeTab = tab
        guard trimmedQuery.count >= Self.minimumQueryLength else {
            resetToIdle()
            return
        }
        // Another kind of result: the last ones aren't of it.
        state = .loading
        answerCame()
        let snapshot = trimmedQuery
        dropItems(unlessFor: snapshot)
        searchTask = Task { [weak self] in
            await self?.performSearch(query: snapshot, tab: tab)
        }
    }

    /// Clear button — empties the field and returns to the idle prompt.
    public func clearQuery() {
        searchTask?.cancel()
        query = ""
        resetToIdle()
    }

    /// Retry wired to the error state's CTA.
    public func refresh() async {
        searchTask?.cancel()
        guard trimmedQuery.count >= Self.minimumQueryLength else {
            resetToIdle()
            return
        }
        awaitAnswer()
        let text = trimmedQuery, tab = activeTab
        // As any other search, so the next letter stops it.
        let search = Task { [weak self] in
            guard let self else { return }
            await performSearch(query: text, tab: tab)
        }
        searchTask = search
        await search.value
    }

    /// The last results stay up until the answer; grey rows only where there is nothing to keep.
    private func awaitAnswer() {
        awaitsMore = false
        if case .loaded = state {
            awaitsAnswer = true
        } else {
            state = .loading
        }
    }

    private func answerCame() {
        awaitsAnswer = false
        awaitsMore = false
    }

    private func resetToIdle() {
        state = .idle
        answerCame()
        failedSources = []
        beaconsUnavailable = false
        items = UniversalSearchItems()
        itemsHaveMore = false
        itemsQuery = nil
        // With nothing searched for there is no "Items" chip to stand on.
        if activeTab == .items { activeTab = .all }
    }

    // MARK: - Fetch

    /// Outcome of one source. `unavailable` is reserved for a 404 on a
    /// feature-gated route — the surface simply doesn't exist here.
    private enum SourceOutcome {
        case results([UniversalSearchResult])
        case failed(message: String)
        case unavailable
    }

    private func performSearch(query text: String, tab: UniversalSearchTab) async {
        if tab == .items {
            await performItemSearch(query: text)
        } else if let kind = tab.kind {
            await performSingleKindSearch(query: text, kind: kind)
        } else {
            await performFanOutSearch(query: text)
        }
    }

    private func performSingleKindSearch(query text: String, kind: UniversalSearchKind) async {
        let outcome = await fetch(kind: kind, query: text, limit: Self.singleTabLimit)
        guard !Task.isCancelled else { return }
        failedSources = []
        beaconsUnavailable = false
        answerCame()
        switch outcome {
        case let .results(rows):
            state = rows.isEmpty ? .empty : .loaded([UniversalSearchSection(kind: kind, results: rows)])
        case .unavailable:
            beaconsUnavailable = kind == .beacon
            state = .empty
        case let .failed(message):
            state = .error(message: message)
        }
    }

    /// Each source shows as it answers. They have a moment to come together first, so what is on screen isn't pushed
    /// about; after it a slow one no longer keeps the others back.
    private func performFanOutSearch(query text: String) async {
        let limit = Self.fanOutLimit
        // First-launch scope: sources hidden for the first launch never count.
        let kinds = UniversalSearchKind.allCases.filter(\.isAvailableAtLaunch)
        var landed = Landed()
        await withTaskGroup(of: Answer.self) { group in
            for kind in kinds {
                group.addTask { await .source(kind, self.fetch(kind: kind, query: text, limit: limit)) }
            }
            group.addTask { await .items(self.fetchItems(query: text)) }
            group.addTask {
                try? await Task.sleep(for: .milliseconds(400))
                return .momentIsOver
            }
            for await answer in group {
                guard !Task.isCancelled else { return }
                landed.take(answer)
                if landed.outcomes.count == kinds.count, landed.items != nil {
                    group.cancelAll()
                    return
                }
                if landed.isLate { showSoFar(landed, of: kinds, for: text) }
            }
        }
        guard !Task.isCancelled else { return }
        showAll(landed, of: kinds, for: text)
    }

    /// One answer of the "All" tab's.
    private enum Answer {
        case source(UniversalSearchKind, SourceOutcome)
        case items(UniversalSearchItems)
        case momentIsOver
    }

    /// What has come of them.
    private struct Landed {
        var outcomes: [UniversalSearchKind: SourceOutcome] = [:]
        var items: UniversalSearchItems?
        var isLate = false

        mutating func take(_ answer: Answer) {
            switch answer {
            case let .source(kind, outcome): outcomes[kind] = outcome
            case let .items(found): items = found
            case .momentIsOver: isLate = true
            }
        }

        func sections(of kinds: [UniversalSearchKind]) -> [UniversalSearchSection] {
            kinds.compactMap { kind in
                guard case let .results(rows)? = outcomes[kind], !rows.isEmpty else { return nil }
                return UniversalSearchSection(kind: kind, results: rows)
            }
        }
    }

    /// Some sources haven't answered: what the others found, once there is anything.
    private func showSoFar(_ landed: Landed, of kinds: [UniversalSearchKind], for text: String) {
        let sections = landed.sections(of: kinds), found = landed.items ?? UniversalSearchItems()
        guard !(sections.isEmpty && found.isEmpty) else { return }
        items = found
        itemsQuery = text
        failedSources = []
        awaitsAnswer = false
        awaitsMore = true
        state = .loaded(sections)
    }

    /// Every source answered or failed.
    private func showAll(_ landed: Landed, of kinds: [UniversalSearchKind], for text: String) {
        let sections = landed.sections(of: kinds), found = landed.items ?? UniversalSearchItems()
        var failed: [UniversalSearchKind] = []
        var unavailable: [UniversalSearchKind] = []
        var lastFailureMessage: String?
        for kind in kinds {
            switch landed.outcomes[kind] {
            case let .failed(message)?:
                failed.append(kind)
                lastFailureMessage = message
            case .unavailable?: unavailable.append(kind)
            case .results?, nil: break
            }
        }
        items = found
        itemsQuery = text
        beaconsUnavailable = unavailable.contains(.beacon)
        answerCame()

        // Every reachable source failed → the screen is genuinely broken.
        if sections.isEmpty, found.isEmpty, failed.count == kinds.count - unavailable.count, !failed.isEmpty {
            failedSources = []
            state = .error(message: lastFailureMessage ?? SearchFailure.words)
            return
        }

        failedSources = failed
        state = sections.isEmpty && found.isEmpty ? .empty : .loaded(sections)
    }

    private func fetch(
        kind: UniversalSearchKind,
        query text: String,
        limit: Int
    ) async -> SourceOutcome {
        // First-launch scope: a hidden source (tasks, Beacons, businesses) is never queried.
        guard kind.isAvailableAtLaunch else { return .results([]) }
        do {
            let rows: [UniversalSearchResult] = switch kind {
            case .task: try await fetchTasks(query: text, limit: limit)
            case .person: try await fetchPeople(query: text, limit: limit)
            case .beacon: try await fetchBeacons(query: text, limit: limit)
            case .business: try await fetchBusinesses(query: text, limit: limit)
            case .home: try await fetchHomes(query: text, limit: limit)
            }
            return .results(rows)
        } catch let error as APIError {
            // A feature-gated route that isn't mounted answers 404. That
            // is "unavailable", not "broken" — never surface it as an
            // error banner over the sources that did answer.
            if case .notFound = error { return .unavailable }
            return .failed(message: error.errorDescription ?? SearchFailure.words)
        } catch {
            return .failed(message: SearchFailure.words)
        }
    }
}

// MARK: - Items of another search

extension UniversalSearchViewModel {
    /// What an earlier search found is let go, so its items and its "Items" chip don't stand under these words.
    private func dropItems(unlessFor text: String) {
        guard itemsQuery != text else { return }
        items = UniversalSearchItems()
        itemsHaveMore = false
        itemsQuery = nil
    }

    /// The "Items" tab's own answer.
    func showItems(_ found: UniversalSearchItems, for text: String) {
        items = found
        itemsQuery = text
        failedSources = []
        beaconsUnavailable = false
        answerCame()
        state = found.isEmpty ? .empty : .loaded([])
    }

    /// The next page of the "Tasks" tab.
    func showMoreTasks(_ rows: [UniversalSearchResult]) {
        guard activeTab == .tasks, case let .loaded(sections) = state, let shown = sections.first else { return }
        let known = Set(shown.results.map(\.id))
        state = .loaded([UniversalSearchSection(kind: .task, results: shown.results + rows.filter { !known.contains($0.id) })])
    }

    func showItemsFailed(_ message: String) {
        answerCame()
        state = .error(message: message)
    }
}
