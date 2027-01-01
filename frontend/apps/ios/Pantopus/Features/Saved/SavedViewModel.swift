//
//  SavedViewModel.swift
//  Pantopus
//
//  Saved: everything a person saved, newest save first, one category at a time or all together. It reads again every
//  time it shows, so something saved or unsaved on a page it opened is right on the way back.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class SavedViewModel: ListOfRowsDataSource {
    /// A row taken off: it stays in its place, so nothing moves under a finger, with the way back on it.
    private struct Taken {
        var undo: String?
    }

    static let all = "all"

    let title = "Saved"
    let topBarAction: TopBarAction? = nil
    let tabs: [ListOfRowsTab] = []
    let fab: FABAction? = nil
    var selectedTab: String

    private(set) var state: ListOfRowsState = .loading
    private(set) var loadMoreError: String?
    var refreshFailureMessage: String?
    /// What didn't work, said once.
    var problem: ToastMessage?

    private let api: APIClient
    private let onOpen: @MainActor (SavedItemDTO) -> Void
    /// "Let Pantopus handle it", on a search for an item.
    private let onHandle: @MainActor (SavedItemDTO) -> Void
    private var items: [SavedItemDTO] = []
    private var categories: [SavedCategoryDTO] = []
    private var total = 0
    private var next: String?
    private var taken: [String: Taken] = [:]
    /// The words typed in "Find in Saved", and the read waiting for the typing to stop.
    private var words = ""
    @ObservationIgnored private var typing: Task<Void, Never>?
    @ObservationIgnored private var asking: Task<Void, Never>?
    @ObservationIgnored private var joining: Task<Void, Never>?
    private var hasRead = false
    private var isReadingMore = false
    /// Goes up with every first page, so an older page's answer is dropped.
    private var reads = 0

    init(
        category: String? = nil,
        api: APIClient = .shared,
        onHandle: @escaping @MainActor (SavedItemDTO) -> Void = { _ in },
        onOpen: @escaping @MainActor (SavedItemDTO) -> Void
    ) {
        selectedTab = category ?? Self.all
        self.api = api
        self.onOpen = onOpen
        self.onHandle = onHandle
    }

    // MARK: - Finding, and the chips

    var searchBar: SearchBarConfig? {
        guard hasSaved else { return nil }
        return SearchBarConfig(placeholder: "Find in Saved", text: words) { [weak self] text in
            Task { @MainActor in self?.find(text) }
        }
    }

    func find(_ text: String) {
        guard text != words else { return }
        words = text
        typing?.cancel()
        typing = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            await self?.startOver()
        }
    }

    private func startOver() async {
        items = []
        next = nil
        state = .loading
        await read()
    }

    private var trimmed: String {
        words.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// There is something to look through; still so while the last of it is taken off on screen.
    private var hasSaved: Bool {
        !categories.isEmpty
    }

    var chipStrip: ChipStripConfig? {
        guard hasSaved else { return nil }
        let chips = [ChipStripConfig.Chip(id: Self.all, label: "All \(total)")]
            + categories.map { ChipStripConfig.Chip(id: $0.key, label: "\($0.label) \($0.count)") }
        return ChipStripConfig(chips: chips, selectedId: selectedTab) { [weak self] id in
            Task { @MainActor in await self?.pick(id) }
        }
    }

    func pick(_ id: String) async {
        guard id != selectedTab else { return }
        selectedTab = id
        await startOver()
    }

    // MARK: - Reading

    func load() async {
        await read()
    }

    func refresh() async {
        await read(asked: true)
    }

    private var category: String? {
        selectedTab == Self.all ? nil : selectedTab
    }

    private func read(asked: Bool = false) async {
        reads += 1
        let mine = reads
        do {
            // As many as are on screen already, so coming back from the twentieth keeps the place.
            let limit = min(max(items.count, 30), 60)
            let page: SavedPageDTO = try await api.request(SavedEndpoints.list(category: category, limit: limit, words: trimmed))
            guard mine == reads else { return }
            take(page, startsOver: true)
        } catch {
            guard mine == reads, !Task.isCancelled else { return }
            if hasRead, state.showsContent {
                if asked { refreshFailureMessage = "Couldn't refresh." }
            } else {
                state = .error(message: "Couldn't load what you saved. Check your connection and try again.")
            }
        }
    }

    func loadMoreIfNeeded() async {
        guard let cursor = next, !isReadingMore, loadMoreError == nil else { return }
        isReadingMore = true
        defer { isReadingMore = false }
        let mine = reads
        do {
            let page: SavedPageDTO = try await api.request(SavedEndpoints.list(category: category, cursor: cursor, words: trimmed))
            guard mine == reads else { return }
            take(page, startsOver: false)
        } catch {
            guard mine == reads, !Task.isCancelled else { return }
            loadMoreError = "Couldn't load more of what you saved."
        }
    }

    func retryLoadMore() async {
        loadMoreError = nil
        await loadMoreIfNeeded()
    }

    private func take(_ page: SavedPageDTO, startsOver: Bool) {
        if startsOver { taken = [:] }
        let known = startsOver ? [] : Set(items.map(\.key))
        items = (startsOver ? [] : items) + page.items.filter { !known.contains($0.key) }
        next = page.nextCursor
        total = page.total
        categories = page.categories
        hasRead = true
        loadMoreError = nil
        draw()
        // Nothing found yet in what was looked through: go on.
        if items.isEmpty, next != nil { Task { await loadMoreIfNeeded() } }
    }

    // MARK: - Rows

    private func draw() {
        guard !items.isEmpty else {
            state = next == nil ? .empty(emptyContent) : .loading
            return
        }
        var sections: [(heading: String, rows: [RowModel])] = []
        for item in items {
            let date = SavedWhen.date(item.savedAt)
            let heading = SavedWhen.heading(date)
            if sections.last?.heading != heading { sections.append((heading, [])) }
            sections[sections.count - 1].rows.append(row(item, day: SavedWhen.day(date)))
        }
        state = .loaded(
            sections: sections.map { RowSection(id: $0.heading, header: $0.heading, rows: $0.rows, style: .card) },
            hasMore: next != nil
        )
    }

    private var emptyContent: ListOfRowsState.EmptyContent {
        let elsewhere = total > 0 && category != nil
        let everything: @Sendable () -> Void = { [weak self] in
            Task { @MainActor in await self?.pick(Self.all) }
        }
        let showAll = elsewhere ? everything : nil
        guard trimmed.isEmpty else {
            return ListOfRowsState.EmptyContent(
                icon: .search,
                headline: "Nothing saved with \u{201C}\(trimmed)\u{201D}",
                subcopy: elsewhere ? "Try another word, or look in everything you saved." : "Try another word.",
                ctaTitle: elsewhere ? "Look in everything" : nil,
                onCTA: showAll
            )
        }
        return ListOfRowsState.EmptyContent(
            icon: .bookmark,
            headline: category == nil ? "Nothing saved yet" : "Nothing saved here",
            subcopy: "Tap Save on a post, a plan, a task or an item, or follow a business, and it waits for you here.",
            ctaTitle: elsewhere ? "See everything you saved" : nil,
            onCTA: showAll
        )
    }

    private func row(_ item: SavedItemDTO, day: String?) -> RowModel {
        if let gone = taken[item.key] { return takenRow(item, undo: gone.undo) }
        let icon = SavedLook.icon(item.category)
        let gradient = SavedLook.gradient(item.available && !item.over ? item.category : nil)
        let picture: ThumbnailImage = item.imageUrl.flatMap(URL.init(string:)).map { .url($0, fallback: icon, gradient: gradient) }
            ?? .icon(icon, gradient: gradient)
        return RowModel(
            id: item.key,
            title: item.title,
            subtitle: item.subtitle,
            template: .statusChip,
            leading: .thumbnail(image: picture, size: .medium),
            trailing: item.removable ? .circularAction(icon: .bookmark, accessibilityLabel: SavedWords.remove(item)) { [weak self] in
                Task { @MainActor in await self?.remove(item) }
            } : .none,
            onTap: { [weak self] in Task { @MainActor in self?.open(item) } },
            body: [item.label, day.map { "Saved \($0)" }].compactMap(\.self).joined(separator: " · "),
            chips: item.status.map { [RowChip(text: $0, tint: .status(.neutral))] },
            highlight: item.available && !item.over ? nil : .muted,
            footer: handled(item)
        )
    }

    private func takenRow(_ item: SavedItemDTO, undo: String?) -> RowModel {
        RowModel(
            id: item.key,
            title: SavedWords.removed(item),
            subtitle: item.following == true || !item.available ? nil : item.title,
            template: .statusChip,
            leading: .thumbnail(image: .icon(SavedLook.icon(item.category), gradient: SavedLook.gradient(nil)), size: .medium),
            trailing: undo == nil ? .none : .pillButton(label: "Undo", tone: .neutral) { [weak self] in
                Task { @MainActor in await self?.putBack(item) }
            }
        )
    }

    private func open(_ item: SavedItemDTO) {
        guard item.available, taken[item.key] == nil else { return }
        onOpen(item)
    }

    // MARK: - Taking one off

    private func remove(_ item: SavedItemDTO) async {
        guard taken[item.key] == nil else { return }
        taken[item.key] = Taken()
        count(item, by: -1)
        draw()
        do {
            let answer: SavedRemovedDTO = try await api.request(SavedEndpoints.remove(kind: item.kind, id: item.itemId))
            // Read again meanwhile: the list no longer has it.
            if taken[item.key] != nil { taken[item.key] = Taken(undo: answer.undo) }
            AccessibilityNotification.Announcement(SavedWords.removed(item)).post()
            tell(item, saved: false)
        } catch {
            if taken.removeValue(forKey: item.key) != nil { count(item, by: 1) }
            problem = ToastMessage(text: "Couldn't take it off Saved. Try again.", kind: .error)
        }
        draw()
    }

    private func putBack(_ item: SavedItemDTO) async {
        guard let token = taken[item.key]?.undo else { return }
        taken[item.key] = Taken()
        draw()
        do {
            _ = try await api.request(SavedEndpoints.undo(token), as: SavedRestoredDTO.self)
            if taken.removeValue(forKey: item.key) != nil { count(item, by: 1) }
            tell(item, saved: true)
        } catch {
            problem = ToastMessage(text: "Couldn't put it back. Save it again from its own page.", kind: .error)
        }
        draw()
    }

    /// Its own page saved it or took it off: the row says so in its place. One the list doesn't have yet joins it.
    func heard(_ change: SavedChange) {
        // One not followed any more can still be here as a saved place.
        if change.kind == "business" { askAboutBusinesses() }
        guard let item = items.first(where: { $0.kind == change.kind && $0.itemId == change.id }) else { return askForNew() }
        guard change.saved || change.kind != "business", change.saved == (taken[item.key] != nil) else { return }
        mark(item, saved: change.saved)
        draw()
    }

    /// A business's page beside the list saves more than the row that opened it. What is new goes on top, as the newest;
    /// the rows already here stay as they are, one taken off with its Undo too.
    private func askForNew() {
        guard hasRead else { return }
        joining?.cancel()
        joining = Task { [weak self, api, category, trimmed, reads] in
            let endpoint = SavedEndpoints.list(category: category, words: trimmed)
            guard let page = try? await api.request(endpoint, as: SavedPageDTO.self), !Task.isCancelled else { return }
            self?.join(page, ifStill: reads)
        }
    }

    private func join(_ page: SavedPageDTO, ifStill read: Int) {
        guard read == reads else { return }
        let known = Set(items.map(\.key))
        items = page.items.prefix { !known.contains($0.key) } + items
        total = page.total
        // One that comes to nothing stays while its row does.
        let empty = categories.filter { old in !page.categories.contains { $0.key == old.key } }
        categories = page.categories + empty.map { SavedCategoryDTO(key: $0.key, label: $0.label, count: 0) }
        draw()
    }

    private func mark(_ item: SavedItemDTO, saved: Bool) {
        taken[item.key] = saved ? nil : Taken()
        count(item, by: saved ? 1 : -1)
    }

    /// A business is one row whether it is followed, saved as a place or both, so the server says what is left of each. The
    /// rows keep their places until the list is read again.
    func askAboutBusinesses() {
        guard items.contains(where: { $0.kind == "business" }) else { return }
        asking?.cancel()
        asking = Task { [weak self, api] in
            let endpoint = SavedEndpoints.list(category: "businesses", limit: 60, words: "")
            guard let page = try? await api.request(endpoint, as: SavedPageDTO.self), !Task.isCancelled else { return }
            self?.took(businesses: page)
        }
    }

    private func took(businesses page: SavedPageDTO) {
        let now = Dictionary(page.items.map { ($0.key, $0) }) { first, _ in first }
        for (place, item) in items.enumerated() where item.kind == "business" && taken[item.key] == nil {
            if var known = now[item.key] {
                known.savedAt = item.savedAt
                items[place] = known
            } else if page.nextCursor == nil {
                mark(item, saved: false)
            }
        }
        draw()
    }

    private func count(_ item: SavedItemDTO, by change: Int) {
        total = max(0, total + change)
        // One that comes to nothing stays while its row does.
        categories = categories.map { known in
            known.key == item.category ? SavedCategoryDTO(key: known.key, label: known.label, count: max(0, known.count + change)) : known
        }
    }
}

private extension SavedViewModel {
    /// Says so to the thing's own page, and for a place or a business to the screens that show saved places.
    func tell(_ item: SavedItemDTO, saved: Bool) {
        if item.kind == "place" || item.kind == "business" {
            HomesStoreReads.savedPlacesChanged(store: ScreenStore.store(for: api))
        }
        SavedChange.tell(item.kind, item.itemId, saved: saved)
    }

    /// A saved search is an alert until its owner says more.
    func handled(_ item: SavedItemDTO) -> RowFooter? {
        guard item.kind == "item_search", ItemDealsFlags.shared.isOn else { return nil }
        return RowFooter(actions: [
            RowFooterAction(
                title: "Let Pantopus handle it", icon: .sparkles, variant: .ghost, identifier: "saved.handle.\(item.itemId)"
            ) { [weak self] in Task { @MainActor in self?.onHandle(item) } }
        ])
    }
}

extension SavedViewModel {
    /// One just taken off too: its page stays open beside the list, where it can be saved again.
    func item(ofRow id: String) -> SavedItemDTO? {
        items.first { $0.key == id }
    }
}
