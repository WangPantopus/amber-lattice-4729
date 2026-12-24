//
//  VaultListViewModel.swift
//  Pantopus
//
//  T6.5e (P19.5) — Backs the Mailbox Vault list. The vault is the
//  user's "keep pile" of saved mail — a personal-pillar surface (sky
//  blue) under the Mailbox stack, not scoped to a home. The VM
//  fetches the user's vault folders, then aggregates items across
//  folders into a single flat list sorted by save date desc.
//
//  Per the design (`vault-frames.jsx`), rows render with a colored
//  type tile, item title, sender · saved-date subtitle, and a
//  folder chip. The view-model produces shell-friendly `RowModel`s
//  so the screen plugs into the shared `ListOfRowsView` shell.
//

// swiftlint:disable file_length type_body_length

import Foundation
import Observation
import SwiftUI

/// View-model for the Mailbox Vault list-of-rows surface.
@Observable
@MainActor
public final class VaultListViewModel: ListOfRowsDataSource {
    // MARK: - ListOfRowsDataSource

    public let title = "Vault"
    public var topBarSubtitle: String? {
        guard case let .loaded(_, total) = phase else { return "Saved from Mailbox" }
        return total == 0
            ? "Saved from Mailbox"
            : "Saved from Mailbox · \(total) item\(total == 1 ? "" : "s")"
    }

    public var topBarAction: TopBarAction? {
        nil
    }

    /// RN's `DRAWER_TABS` (`src/app/mailbox/vault.tsx:12`) — the vault is
    /// drawer-scoped and the strip switches which drawer's folders load.
    static let drawerTabs: [ListOfRowsTab] = [
        ListOfRowsTab(id: "personal", label: "Me"),
        ListOfRowsTab(id: "home", label: "Home"),
        ListOfRowsTab(id: "business", label: "Business")
    ]

    /// Over the rows, except where the folders have their own column: there they sit over the folders they switch.
    public var tabs: [ListOfRowsTab] {
        showsFolders ? [] : Self.drawerTabs
    }

    public var selectedTab: String = "personal" {
        didSet {
            guard oldValue != selectedTab else { return }
            allRows = []
            folderRowsLoaded = false
            folders = []
            folderTotals = [:]
            openFolderId = nil
            folderPageError = nil
            // Search results cover every drawer, so they stay on screen while
            // the new drawer's folders load behind them.
            if !showsSearchResults { phase = .loading }
            Task { @MainActor [weak self] in await self?.fetch() }
        }
    }

    public var fab: FABAction? {
        FABAction(
            icon: .plus,
            accessibilityLabel: "Save mail to vault",
            variant: .secondaryCreate,
            tint: .sky
        ) { @Sendable in
            Task { @MainActor in self.onAddTapped() }
        }
    }

    public var state: ListOfRowsState {
        switch phase {
        case .loading:
            return .loading
        case let .searchLoaded(results, total):
            guard !results.isEmpty else { return .empty(Self.noMatchesContent) }
            return .loaded(
                sections: [
                    RowSection(
                        id: "vaultSearch",
                        header: "\(total) result\(total == 1 ? "" : "s") · All drawers",
                        rows: results.map(searchRow(for:))
                    )
                ],
                hasMore: false
            )
        case let .loaded(rows, total):
            if let folder = openFolder, let state = folderState(folder, rows: rows) { return state }
            // Saved items that a short query filters out are "no matches",
            // not an empty vault.
            if rows.isEmpty, total > 0 { return .empty(Self.noMatchesContent) }
            guard !rows.isEmpty else {
                return .empty(
                    ListOfRowsState.EmptyContent(
                        icon: .archive,
                        headline: "Your vault is empty",
                        subcopy: "Save mail to keep it. Anything you bookmark from your Mailbox lands here — "
                            + "civic notices, permits, receipts, scanned letters.",
                        ctaTitle: "Open Mailbox"
                    ) { @Sendable in
                        Task { @MainActor in self.onOpenMailbox() }
                    }
                )
            }
            return .loaded(
                sections: [RowSection(rows: rows.map(row(for:)))],
                hasMore: false
            )
        case let .error(message):
            return .error(message: message)
        }
    }

    public var searchBar: SearchBarConfig? {
        SearchBarConfig(
            placeholder: "Search sender, amount, date…",
            text: query,
            onChange: { @Sendable [weak self] text in
                // The field's setter runs on the main actor. Updating in the
                // same pass keeps the shell's binding from reading back the
                // previous query (a deleted last letter would reappear).
                MainActor.assumeIsolated { self?.onQueryChange(text) }
            },
            onSubmit: { @Sendable [weak self] in
                Task { @MainActor in await self?.performSearch() }
            }
        )
    }

    private static let noMatchesContent = ListOfRowsState.EmptyContent(
        icon: .search,
        headline: "No matches found",
        subcopy: "Nothing in your archive matches that. Try a sender name, an amount "
            + "like $87, or a month like March 2025."
    )

    // MARK: - Internal state

    /// Local phase — finer-grained than `ListOfRowsState` because the
    /// shell's `state` is recomputed from this on every observation.
    private enum Phase {
        case loading
        case loaded(rows: [VaultListRow], total: Int)
        /// Server-side search results (`GET …/vault/search`) — replaces the
        /// folder view for as long as the query is ≥ 2 characters.
        case searchLoaded(results: [VaultSearchResultDTO], total: Int)
        case error(message: String)
    }

    /// RN debounces the search field by 300 ms
    /// (`src/app/mailbox/vault.tsx:56`).
    private static let searchDebounceNanos: UInt64 = 300_000_000
    /// RN only searches once the trimmed query is longer than one
    /// character (`src/app/mailbox/vault.tsx:55`).
    private static let minimumSearchLength = 2

    private var phase: Phase = .loading
    private var searchTask: Task<Void, Never>?
    /// Unfiltered union of every row fetched on the last load. The
    /// `phase`'s rows are the post-filter view.
    private var allRows: [VaultListRow] = []
    /// The current drawer's folders were read, so `allRows` can be shown
    /// again when a search ends (including one that failed).
    private var folderRowsLoaded = false
    private(set) var folders: [VaultFolderDTO] = []
    public var query: String = ""

    /// The folders have their own column beside the saved items (`VaultListView`, on a big screen). A picked folder
    /// narrows the list only then: without the column the list is every folder's, as on a phone.
    var showsFolders = false {
        didSet {
            guard oldValue != showsFolders else { return }
            recomputeFromCache()
        }
    }

    /// The folder picked in that column; nil for everything saved.
    private var openFolderId: String?
    /// The drawer's folders are being read.
    private(set) var isLoadingFolders = false
    /// Counts the reads of the folders as they start, so one that ends late doesn't end the loading of a newer one.
    private var startedReads = 0
    /// Counts the picks in that column that make the list anew: it opens at its top, whatever the last one was scrolled
    /// to, and with an empty search field (the field keeps its own text).
    private(set) var listResets = 0
    /// How many items each folder holds, as its last page said.
    private var folderTotals: [String: Int] = [:]
    /// The folder whose next page is being read.
    private var pagingFolderId: String?
    /// Why the picked folder's next page failed.
    private var folderPageError: String?
    /// Shown under that folder's items only, not under a search's matches or the list of every folder.
    public var loadMoreError: String? {
        guard case .loaded = phase, openFolder != nil, query.isEmpty else { return nil }
        return folderPageError
    }

    /// Counts the reads of the folders, so a page asked for before one isn't added after it.
    private var folderReads = 0
    /// The person's Homes, to name their cabinets when there are several.
    private var homes: [DrawerListResponse.MailboxHome] = []

    private let api: APIClient
    private let onOpenItem: (String) -> Void
    private let onAddTapped: () -> Void
    private let onOpenMailbox: () -> Void

    init(
        api: APIClient = .shared,
        drawer: String = "personal",
        onOpenItem: @escaping (String) -> Void = { _ in },
        onAddTapped: @escaping () -> Void = {},
        onOpenMailbox: @escaping () -> Void = {}
    ) {
        self.api = api
        self.onOpenItem = onOpenItem
        self.onAddTapped = onAddTapped
        self.onOpenMailbox = onOpenMailbox
        // Assigned after the stored callbacks so the `didSet` refetch —
        // which only fires on a *change* — never runs during init.
        selectedTab = drawer
    }

    /// The drawer the folder pane is scoped to. Driven by the tab strip.
    private var drawer: String {
        selectedTab
    }

    // MARK: - Load

    /// Showing the screen (again, after an opened item): what is on screen
    /// stays, search results included. A failed read or search runs again.
    public func load() async {
        switch phase {
        case .loaded, .searchLoaded:
            return
        case .loading, .error:
            break
        }
        phase = .loading
        if isSearching, folderRowsLoaded {
            await performSearch()
        } else {
            await fetch()
        }
    }

    public func refresh() async {
        if isSearching {
            await performSearch()
            return
        }
        guard showsFolders else { return await fetch() }
        // Picking a folder makes the list anew, which would stop a read that belongs to the old one's pull to refresh.
        await Task { await fetch() }.value
    }

    /// The next page of the picked folder. The list of every folder shows each one's latest items only.
    public func loadMoreIfNeeded() async {
        guard case .loaded = phase, let folder = openFolder, hasMore(in: folder), pagingFolderId != folder.id else { return }
        let read = folderReads
        pagingFolderId = folder.id
        folderPageError = nil
        do {
            let page: VaultFolderItemsResponse = try await api.request(
                MailboxVaultEndpoints.folderItems(folderId: folder.id, limit: Self.pageSize, offset: rows(in: folder).count)
            )
            if pagingFolderId == folder.id { pagingFolderId = nil }
            // The folders were read again meanwhile: this page may not follow what is listed now.
            guard read == folderReads, folders.contains(folder) else { return await loadMoreIfNeeded() }
            let listed = Set(allRows.map(\.id))
            let new = page.items.filter { !listed.contains($0.id) }
            allRows = Self.newestFirst(allRows + new.map { VaultListRow(id: $0.id, item: $0, folder: folder) })
            // An empty page ends the folder, whatever its count says.
            folderTotals[folder.id] = page.items.isEmpty ? rows(in: folder).count : page.total
            recomputeFromCache()
        } catch {
            if pagingFolderId == folder.id { pagingFolderId = nil }
            guard read == folderReads, openFolder == folder else { return }
            folderPageError = (error as? APIError)?.errorDescription ?? "Couldn't load more from this folder."
        }
    }

    public func retryLoadMore() async {
        await loadMoreIfNeeded()
    }

    /// `true` once the trimmed query clears RN's two-character threshold —
    /// the point at which the vault stops filtering the fetched folder rows
    /// and starts asking the server to search the whole archive.
    public var isSearching: Bool {
        query.trimmingCharacters(in: .whitespacesAndNewlines).count >= Self.minimumSearchLength
    }

    /// Server results for the current query are on screen.
    private var showsSearchResults: Bool {
        if case .searchLoaded = phase { return isSearching }
        return false
    }

    public func onQueryChange(_ text: String) {
        query = text
        searchTask?.cancel()
        guard isSearching else {
            // Below the threshold we're back on the folder view — drop any
            // server results (or a failed search) and re-apply the local
            // filter. A folder read still loading or failed stays as it is.
            if folderRowsLoaded {
                phase = .loaded(rows: listedRows, total: allRows.count)
            }
            return
        }
        // Narrow the already-fetched rows straight away so the field feels
        // live, then let the debounced server search replace them.
        recomputeFromCache()
        searchTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: Self.searchDebounceNanos)
            guard !Task.isCancelled else { return }
            await self?.performSearch()
        }
    }

    /// `GET /api/mailbox/v2/p2/vault/search` — searches every drawer, not
    /// just the rows the folder pane already fetched.
    public func performSearch() async {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count >= Self.minimumSearchLength else { return }
        do {
            let response: VaultSearchResponse = try await api.request(
                MailboxVaultEndpoints.search(query: trimmed)
            )
            // A slower in-flight search must not clobber a newer query.
            guard query.trimmingCharacters(in: .whitespacesAndNewlines) == trimmed else { return }
            phase = .searchLoaded(
                results: response.results,
                total: response.total ?? response.results.count
            )
        } catch {
            guard !Task.isCancelled,
                  query.trimmingCharacters(in: .whitespacesAndNewlines) == trimmed else { return }
            phase = .error(
                message: (error as? APIError)?.errorDescription
                    ?? "Couldn't search your vault."
            )
        }
    }

    /// Public so tests can inject decoded payloads without standing
    /// the whole network stack up.
    public func ingest(folders: [VaultFolderDTO], itemsByFolder: [String: [VaultMailItemDTO]]) {
        self.folders = folders
        allRows = Self.flatten(folders: folders, itemsByFolder: itemsByFolder)
        folderRowsLoaded = true
        folderReads += 1
        if !folders.contains(where: { $0.id == openFolderId }) { openFolderId = nil }
        // Server results for the current query stay until the search ends.
        if showsSearchResults { return }
        phase = .loaded(rows: listedRows, total: allRows.count)
    }

    // MARK: - Helpers

    /// Items read at a time from a folder.
    private static let pageSize = 20

    private func fetch() async {
        let drawer = drawer
        startedReads += 1
        let read = startedReads
        isLoadingFolders = true
        // However this read ends, stopped halfway included.
        defer { if read == startedReads { isLoadingFolders = false } }
        do {
            let folderResp: VaultFoldersResponse = try await api.request(
                MailboxVaultEndpoints.folders(drawer: drawer)
            )
            // Another drawer was picked meanwhile: its own read fills the list and the folders.
            guard drawer == self.drawer else { return }
            let folders = folderResp.folders
            self.folders = folders

            // Fetch up to 20 items per folder in parallel and union the
            // results. The design's "Recent" pane shows the freshest
            // items across folders; client-side aggregation keeps the
            // request count modest for the common case.
            let perFolderLimit = Self.pageSize
            var itemsByFolder: [String: [VaultMailItemDTO]] = [:]
            var totals: [String: Int] = [:]
            await withTaskGroup(of: (String, VaultFolderItemsResponse?).self) { group in
                for folder in folders {
                    group.addTask { [api, folder] in
                        do {
                            let resp: VaultFolderItemsResponse = try await api.request(
                                MailboxVaultEndpoints.folderItems(
                                    folderId: folder.id,
                                    limit: perFolderLimit
                                )
                            )
                            return (folder.id, resp)
                        } catch {
                            return (folder.id, nil)
                        }
                    }
                }
                for await (folderId, page) in group {
                    itemsByFolder[folderId] = page?.items ?? []
                    totals[folderId] = page?.total
                }
            }
            // Stopped halfway (the list was made anew or left): the next `load()` reads it all.
            guard drawer == self.drawer, !Task.isCancelled else { return }
            folderTotals = totals
            folderPageError = nil
            ingest(folders: folders, itemsByFolder: itemsByFolder)
        } catch {
            guard drawer == self.drawer, !Task.isCancelled else { return }
            if showsSearchResults { return }
            phase = .error(
                message: (error as? APIError)?.errorDescription
                    ?? "Couldn't load your vault."
            )
        }
    }

    private func recomputeFromCache() {
        guard case .loaded = phase else { return }
        phase = .loaded(rows: listedRows, total: allRows.count)
    }

    static func flatten(
        folders: [VaultFolderDTO],
        itemsByFolder: [String: [VaultMailItemDTO]]
    ) -> [VaultListRow] {
        let folderById = Dictionary(uniqueKeysWithValues: folders.map { ($0.id, $0) })
        let allRows: [VaultListRow] = itemsByFolder.flatMap { folderId, items in
            items.map { item in
                VaultListRow(
                    id: item.id,
                    item: item,
                    folder: folderById[folderId] ?? folderById[item.vaultFolderId ?? ""]
                )
            }
        }
        return newestFirst(allRows)
    }

    private static func newestFirst(_ rows: [VaultListRow]) -> [VaultListRow] {
        rows.sorted { lhs, rhs -> Bool in
            (lhs.item.createdAt ?? "") > (rhs.item.createdAt ?? "")
        }
    }

    static func filter(rows: [VaultListRow], query: String) -> [VaultListRow] {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return rows }
        let needle = trimmed.lowercased()
        return rows.filter { row in
            let haystack = [
                row.title,
                row.subtitle,
                row.folder?.label
            ].compactMap { $0 }.joined(separator: " ").lowercased()
            return haystack.contains(needle)
        }
    }

    private func row(for vaultRow: VaultListRow) -> RowModel {
        let mailType = MailboxVaultMailType.fromRaw(vaultRow.item.mailType ?? vaultRow.item.type)
        let typeIcon = mailType.icon
        let typeTint = mailType.accent
        // Under its folder's own name the chip would only repeat it.
        let folderChip: RowChip? = openFolder != nil ? nil : vaultRow.folder.map { folder in
            RowChip(
                text: folder.label,
                icon: MailboxVaultFolderIcon.fromRaw(folder.icon).icon,
                tint: .status(.neutral)
            )
        }
        let itemId = vaultRow.id
        return RowModel(
            id: itemId,
            title: vaultRow.title,
            subtitle: vaultRow.subtitle,
            template: .fileChevron,
            leading: .icon(typeIcon, tint: typeTint),
            trailing: .kebab,
            onTap: { @Sendable in Task { @MainActor in self.onOpenItem(itemId) } },
            onSecondary: { @Sendable in Task { @MainActor in self.onOpenItem(itemId) } },
            chips: folderChip.map { [$0] }
        )
    }

    /// Row projection for a server-side search hit. Mirrors RN's result
    /// card (`src/app/mailbox/vault.tsx:134`): sender + date on the top
    /// line, preview underneath, and a drawer chip plus a "→ subject"
    /// matched-field chip.
    private func searchRow(for result: VaultSearchResultDTO) -> RowModel {
        let mailType = MailboxVaultMailType.fromRaw(result.mailType ?? result.type)
        var chips: [RowChip] = []
        if let drawer = result.drawer, !drawer.isEmpty {
            chips.append(RowChip(text: drawer.capitalized, tint: .status(.neutral)))
        }
        if let matchField = result.matchField, !matchField.isEmpty {
            chips.append(RowChip(text: "→ \(matchField)", tint: .status(.success)))
        }
        let title = result.senderDisplay
            ?? result.senderBusinessName
            ?? result.subject
            ?? "Saved mail"
        let preview = result.matchExcerpt?.isEmpty == false
            ? result.matchExcerpt
            : (result.previewText ?? result.subject)
        let subtitle = [preview, VaultListRow.savedAtLabel(result.createdAt)]
            .compactMap { $0?.isEmpty == false ? $0 : nil }
            .joined(separator: " · ")
        let itemId = result.id
        return RowModel(
            id: itemId,
            title: title,
            subtitle: subtitle.isEmpty ? nil : subtitle,
            template: .fileChevron,
            leading: .icon(mailType.icon, tint: mailType.accent),
            trailing: .chevron,
            onTap: { @Sendable in Task { @MainActor in self.onOpenItem(itemId) } },
            chips: chips.isEmpty ? nil : chips
        )
    }
}

// MARK: - Folders beside the saved items (big screens)

extension VaultListViewModel {
    /// The picked folder, while the folders show beside the list.
    var openFolder: VaultFolderDTO? {
        showsFolders ? folders.first { $0.id == openFolderId } : nil
    }

    /// The folder column's picked row: nil is "All saved mail". None is while a search lists every drawer's matches.
    func isListed(_ folder: VaultFolderDTO?) -> Bool {
        !isSearching && openFolder?.id == folder?.id
    }

    /// The folders as the Mail tab's Vault groups them: one cabinet, or one per Home, named when there are several.
    var cabinets: [MailVaultCabinet] {
        MailVaultCabinet.cabinets(of: folders, homeMail: selectedTab == "home", homes: homes)
    }

    var needsHomeNames: Bool {
        cabinets.count > 1 && homes.isEmpty
    }

    /// Reads the Homes' names; without them each cabinet says "Your home".
    func loadHomeNames() async {
        guard needsHomeNames,
              let response: DrawerListResponse = try? await api.request(MailboxV2Endpoints.drawers()) else { return }
        homes = response.homes
    }

    /// Lists one folder's items, or everything saved (nil). It ends a search, whose matches come from every drawer.
    func openFolder(_ folder: VaultFolderDTO?) {
        openFolderId = folder?.id
        folderPageError = nil
        let endsSearch = !query.isEmpty
        if endsSearch {
            searchTask?.cancel()
            query = ""
        }
        // While the first rows are still being read, the list on screen is the one reading them.
        if endsSearch || folderRowsLoaded { listResets += 1 }
        guard folderRowsLoaded else {
            // Still being read, or that failed behind a search's matches.
            phase = .loading
            if !isLoadingFolders { Task { await fetch() } }
            return
        }
        phase = .loaded(rows: listedRows, total: allRows.count)
        // A folder whose first page failed with the others has nothing to scroll to its end.
        if let folder, rows(in: folder).isEmpty { Task { await loadMoreIfNeeded() } }
    }

    /// The rows the list shows: the picked folder's or every folder's, narrowed by a short query.
    private var listedRows: [VaultListRow] {
        Self.filter(rows: openFolder.map(rows(in:)) ?? allRows, query: query)
    }

    private func rows(in folder: VaultFolderDTO) -> [VaultListRow] {
        allRows.filter { $0.folder?.id == folder.id }
    }

    private func hasMore(in folder: VaultFolderDTO) -> Bool {
        rows(in: folder).count < folderTotals[folder.id] ?? folder.itemCount ?? 0
    }

    /// The list of one folder; nil where a short query leaves none of its items (the shared "no matches").
    private func folderState(_ folder: VaultFolderDTO, rows: [VaultListRow]) -> ListOfRowsState? {
        let hasMore = query.isEmpty && hasMore(in: folder)
        if rows.isEmpty, !hasMore {
            guard query.isEmpty else { return nil }
            return .empty(ListOfRowsState.EmptyContent(
                icon: .archive,
                headline: "Nothing in this folder yet",
                subcopy: "Save a piece of mail to \(folder.label) and it waits here."
            ))
        }
        let section = RowSection(id: "vaultFolder_\(folder.id)", header: folder.label, rows: rows.map(row(for:)))
        return .loaded(sections: rows.isEmpty ? [] : [section], hasMore: hasMore)
    }
}

/// Projected flat row — survives the cross-folder union with enough
/// context for the row mapping helper.
public struct VaultListRow: Sendable, Hashable, Identifiable {
    public let id: String
    public let item: VaultMailItemDTO
    public let folder: VaultFolderDTO?

    public init(id: String, item: VaultMailItemDTO, folder: VaultFolderDTO?) {
        self.id = id
        self.item = item
        self.folder = folder
    }

    public var title: String {
        item.displayTitle
            ?? item.subject
            ?? item.previewText
            ?? "Saved mail"
    }

    public var subtitle: String {
        let sender = item.senderBusinessName ?? item.senderAddress ?? "Unknown sender"
        if let saved = Self.savedAtLabel(item.createdAt) {
            return "\(sender) · \(saved)"
        }
        return sender
    }

    static func savedAtLabel(_ iso: String?) -> String? {
        guard let iso, !iso.isEmpty else { return nil }
        let isoFull = ISO8601DateFormatter()
        isoFull.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        plain.formatOptions = [.withInternetDateTime]
        guard let date = isoFull.date(from: iso) ?? plain.date(from: iso) else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "MMM d"
        return "Saved \(formatter.string(from: date))"
    }
}

/// Classification for the leading type-icon tile. Maps the backend's
/// `mail.mail_type` / `mail.type` strings to a Pantopus icon + accent
/// from the design's mail-type palette.
public enum MailboxVaultMailType: Sendable, Hashable {
    case letter
    case notice
    case permit
    case receipt
    case parcel
    case scan
    case doc

    public static func fromRaw(_ raw: String?) -> MailboxVaultMailType {
        guard let raw = raw?.lowercased() else { return .letter }
        switch raw {
        case "notice", "civic", "community", "announcement": return .notice
        case "permit", "license", "certified": return .permit
        case "receipt", "invoice", "bill": return .receipt
        case "package", "parcel", "delivery": return .parcel
        case "scan", "scanned", "scanned_letter": return .scan
        case "doc", "document", "booklet", "coupon": return .doc
        default: return .letter
        }
    }

    public var icon: PantopusIcon {
        switch self {
        case .letter: .mail
        case .notice: .megaphone
        case .permit: .stamp
        case .receipt: .receiptText
        case .parcel: .package
        case .scan: .scanLine
        case .doc: .fileText
        }
    }

    public var accent: Color {
        switch self {
        case .letter: Theme.Color.primary600
        case .notice: Theme.Color.business
        case .permit: Theme.Color.warning
        case .receipt: Theme.Color.success
        case .parcel: Theme.Color.warning
        case .scan: Theme.Color.error
        case .doc: Theme.Color.appTextSecondary
        }
    }
}

/// Classification for the folder chip icon. Backend stores `icon` as
/// an emoji on the system folders; we map the common labels to a
/// Pantopus icon so the chip renders with the design's glyph.
public enum MailboxVaultFolderIcon: Sendable, Hashable {
    case civic
    case receipts
    case health
    case finance
    case travel
    case keepsakes
    case generic

    public static func fromRaw(_ raw: String?) -> MailboxVaultFolderIcon {
        guard let raw = raw?.lowercased() else { return .generic }
        if raw.contains("📋") || raw.contains("📜") || raw.contains("🏛") || raw.contains("civic") || raw.contains("permit") {
            return .civic
        }
        if raw.contains("🧾") || raw.contains("receipt") || raw.contains("invoice") {
            return .receipts
        }
        if raw.contains("🏥") || raw.contains("health") || raw.contains("medical") {
            return .health
        }
        if raw.contains("🏦") || raw.contains("💳") || raw.contains("bank") || raw.contains("finance") || raw.contains("tax") {
            return .finance
        }
        if raw.contains("✈") || raw.contains("plane") || raw.contains("travel") {
            return .travel
        }
        if raw.contains("📩") || raw.contains("keepsake") || raw.contains("letter") {
            return .keepsakes
        }
        return .generic
    }

    public var icon: PantopusIcon {
        switch self {
        case .civic: .landmark
        case .receipts: .receipt
        case .health: .heartPulse
        case .finance: .piggyBank
        case .travel: .plane
        case .keepsakes: .mailOpen
        case .generic: .folderLock
        }
    }
}
