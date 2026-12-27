//
//  SearchListShell.swift
//  Pantopus
//
//  P4.1 — Reusable search-list scaffold. Owns the search bar, 250ms
//  debounce, recent-queries section, and the four lifecycle states
//  (recent / typing-shimmer / results / empty). Concrete screens hand
//  in their fetched results + an empty-state payload and a row builder.
//
//  The shell is fully decoupled from any specific data source — callers
//  drive `query` via a `Binding`, supply `results` + `isLoading`, and
//  wire a `RecentQueriesStore` if they want persistence (see
//  `SearchListState.swift`).
//

import SwiftUI

/// Reusable search-list shell. Generic over the result type so concrete
/// screens get type-safe row builders without leaking their domain type
/// into the shell.
///
/// Layout:
///   ┌──────────────────────────────────────────┐
///   │  ‹  [ 🔍  query…                  ✕ ]   │  Header  (cancel + field + clear)
///   ├──────────────────────────────────────────┤
///   │  RECENT                                   │
///   │  🕒  recent query                         │
///   │  🕒  recent query                         │  Body — phase-driven:
///   │  ...                                      │   recent / typing / results / empty
///   └──────────────────────────────────────────┘
public struct SearchListShell<Result: Hashable & Sendable, Row: View>: View {
    private let placeholder: String
    @Binding private var query: String
    private let results: [Result]
    private let isLoading: Bool
    private let recentQueries: [String]
    private let onRecentTap: (String) -> Void
    private let emptyState: EmptyStateContent
    /// The last search couldn't be read: under `emptyState`'s words, "Try again".
    private let tryAgain: (@MainActor () -> Void)?
    /// Optional chrome rendered between the search field and the phase
    /// body — e.g. a category-chip filter strip. Visible in every phase
    /// so the user can pre-filter before (or while) typing. `nil` keeps
    /// the original field-then-results layout for callers without filters.
    private let filters: AnyView?
    private let row: (Result) -> Row
    private let onCancel: () -> Void
    /// The field takes the keyboard when the search opens. A caller whose
    /// search outlives this screen (Messages keeps its search across a fold or
    /// a turn of the iPhone Duo) passes false once it has opened, so the
    /// rebuilt screen doesn't put the keyboard back over what was being read.
    private let focusesOnOpen: Bool
    /// `results` show before anything is typed too: the search opens on everything there is to find.
    private let listsBeforeTyping: Bool
    /// The result at the top of the list, kept by a caller whose search
    /// outlives this screen: the rebuilt list opens there, not at its top.
    private let topResult: Binding<Result?>?
    /// The results' columns on an iPad and the Duo (`WideLayout.gridColumns`), nil for one list. `row` then gives one
    /// view for each result, with its own margins; the narrowest column holds those too.
    private let resultColumns: [GridItem]?
    /// Under the results, across all their columns ("Show more").
    private let resultsFooter: AnyView?
    /// `topResult` as this screen was made, before its own first layout
    /// moves it: where the rebuilt list goes back to.
    @State private var returnTopResult: Result?
    /// How a result opens beside the results on a big screen, nil where it always pushes (`opensBeside`).
    private var beside: Beside?
    /// What ↩ does with a result that doesn't open beside the others, nil where the search has no keys (`opensFromKeys`).
    private var openFromKeys: (@MainActor (Result) -> Void)?
    @State private var keys = SearchListKeys<Result>()
    /// The result open beside the results. Another one asks first while words typed in it weren't sent.
    @State private var openItem = BesideForm<SearchListOpened<Result>>()
    /// The open result, just changed from its own screen: when that takes it out of the results, it stays open this once.
    @State private var openedChange: SearchListOpenedChange?
    /// The last change the results were read again for.
    @State private var readChange: SearchListOpenedChange?
    /// Results showed before the ones being read now, so the note beside them doesn't blink with every letter typed.
    @State private var hadResults = false

    /// 250ms-debounced echo of `query`. The shell uses this to gate
    /// the transition from "typing-shimmer" to "show empty" so the user
    /// doesn't see an empty-result flash on every keystroke.
    @State private var debouncedQuery: String = ""
    @FocusState private var fieldFocused: Bool
    @Environment(\.keysRest) private var keysRest
    /// The field takes the keyboard when the search opens, not again on the
    /// way back from a result (it came back by itself, founder report 2026-10-29).
    @State private var focusedOnOpen = false
    /// It took the cursor over a list, for an attached keyboard: until something is typed, a tap on a row opens it.
    @State private var tookCursorOverList = false

    public init(
        placeholder: String,
        query: Binding<String>,
        results: [Result],
        isLoading: Bool,
        recentQueries: [String] = [],
        onRecentTap: @escaping (String) -> Void = { _ in },
        filters: AnyView? = nil,
        emptyState: EmptyStateContent,
        tryAgain: (@MainActor () -> Void)? = nil,
        focusesOnOpen: Bool = true,
        listsBeforeTyping: Bool = false,
        topResult: Binding<Result?>? = nil,
        resultColumns: [GridItem]? = nil,
        resultsFooter: AnyView? = nil,
        @ViewBuilder row: @escaping (Result) -> Row,
        onCancel: @escaping () -> Void
    ) {
        self.focusesOnOpen = focusesOnOpen
        self.listsBeforeTyping = listsBeforeTyping
        self.topResult = topResult
        self.resultColumns = resultColumns
        self.resultsFooter = resultsFooter
        _returnTopResult = State(initialValue: topResult?.wrappedValue)
        self.placeholder = placeholder
        // The field writes its text back when typing ends: not a new search.
        _query = Binding(get: { query.wrappedValue }, set: { if $0 != query.wrappedValue { query.wrappedValue = $0 } })
        self.results = results
        self.isLoading = isLoading
        self.recentQueries = recentQueries
        self.onRecentTap = onRecentTap
        self.filters = filters
        self.emptyState = emptyState
        self.tryAgain = tryAgain
        self.row = row
        self.onCancel = onCancel
    }

    /// On a big screen wide enough, the search keeps a column and a result opens beside it (`ListBesideDetail`) with the
    /// view `detail` gives for it; a result it gives none for pushes as before, as every result does on phones and in
    /// narrow windows. A `ListRowCard` row opens beside by itself. A row of the search's own asks
    /// `@Environment(\.searchResultOpener)` first, `if opener?(result) != true { push(result) }`, and tints itself while
    /// `opener?.isOpen == true`.
    /// - Parameters:
    ///   - searchFailed: the last search couldn't be read (offline), so having no results doesn't close the open one.
    ///   - onItemChanged: the open result changed, was deleted or closed itself (`\.besideList`): read the results of
    ///     the same search again, and return once they are read.
    public func opensBeside(
        placeholder: String = "Pick a result to see it here.",
        searchFailed: Bool = false,
        onItemChanged: @escaping @MainActor () async -> Void,
        _ detail: @escaping @MainActor (Result) -> AnyView?
    ) -> Self where Result: Identifiable {
        var copy = self
        copy.beside = Beside(
            placeholder: placeholder,
            searchFailed: searchFailed,
            id: { AnyHashable($0.id) },
            onItemChanged: onItemChanged,
            detail: detail
        )
        return copy
    }

    /// From an iPad's keyboard ↓ in the field goes to the first result, ↑ ↓ through them, and ↩ opens the one they are on:
    /// beside the others where it does (`opensBeside`), else by `open`, what a tap on it does. A `ListRowCard` shows the
    /// keys by itself, a row of the search's own with `searchResultKeyTint(cornerRadius:)`.
    public func opensFromKeys(_ open: @escaping @MainActor (Result) -> Void) -> Self {
        var copy = self
        copy.openFromKeys = open
        return copy
    }

    public var body: some View {
        Group {
            if let beside {
                resultsBesideDetail(beside)
            } else {
                searchColumn(opensBeside: false)
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("searchListShell")
        .task(id: query) {
            // Wait 250ms before promoting the live `query` into the debounced echo. If the user keeps typing, `task(id:)`
            // cancels the prior task before `Task.sleep` returns — the cancellation throws and `try?` swallows it.
            try? await Task.sleep(nanoseconds: 250_000_000)
            debouncedQuery = query
        }
        .onAppear {
            guard focusesOnOpen, !focusedOnOpen else { return }
            focusedOnOpen = true
            fieldFocused = true
        }
        // A search that lists before typing leaves the cursor until the field is tapped, so the keyboard doesn't cover
        // the list; with one attached nothing covers it, and typing starts at once.
        .onOpeningWithKeyboard {
            guard WideLayout.isBigScreen, listsBeforeTyping, query.isEmpty, openedResult == nil, !focusedOnOpen else { return }
            focusedOnOpen = true
            tookCursorOverList = true
            fieldFocused = true
        }
    }

    /// The bar, the filters and the results. `opensBeside`: a result opens beside them, else it pushes.
    private func searchColumn(opensBeside: Bool) -> some View {
        VStack(spacing: Spacing.s0) {
            header
            Divider().background(Theme.Color.appBorderSubtle).topBarSpansWindow()
            if let filters {
                filters
            }
            switch phase {
            case .recent: SearchListRecents(queries: recentQueries, onTap: onRecentTap)
            case .typing: SearchResultsShimmer(columns: resultColumns)
            case .results: resultsSection(opensBeside: opensBeside)
            case .empty: emptySection
            }
        }
    }

    // MARK: - Header (cancel + search field + clear)

    private var header: some View {
        HStack(spacing: Spacing.s2) {
            Button { if openItem.canLeave() { onCancel() } } label: {
                Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
                    .pointerHighlight()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Cancel search")
            .accessibilityIdentifier("searchListCancel")

            HStack(spacing: Spacing.s2) {
                Icon(.search, size: 16, color: Theme.Color.appTextSecondary)
                    .allowsHitTesting(false)
                TextField(placeholder, text: $query)
                    .font(Theme.Font.role(.body))
                    .foregroundStyle(Theme.Color.appText)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .focused($fieldFocused)
                    .onKeyPress(.downArrow) { goToResults() }
                    .onChange(of: fieldFocused) { _, isTyping in if isTyping { keys.row = nil } }
                    // The placeholder disappears once a query is typed; keep it as the field's name.
                    .accessibilityLabel(placeholder)
                    .accessibilityIdentifier("searchListField")
                if !query.isEmpty {
                    Button {
                        query = ""
                    } label: {
                        Icon(.x, size: 16, color: Theme.Color.appTextSecondary)
                            .frame(width: 32, height: 32)
                            .contentShape(Rectangle())
                            .pointerHighlight(cornerRadius: Radii.pill)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                    .accessibilityIdentifier("searchListClear")
                }
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, Spacing.s2)
            // Clearing the field keeps typing.
            .typesInFieldOnTap($fieldFocused)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            // On an iPad the field keeps its place over the results while the bar spans the window.
            .keepsColumnWidthInSpanningBar(besides: 3 * Spacing.s2 + 44)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appSurface)
        // On an iPad the bar runs the window's width, Back in its top-left corner.
        .topBarSpansWindow()
    }

    // MARK: - Body phase

    /// What is the shell rendering right now?
    private enum BodyPhase {
        case recent
        case typing
        case results
        case empty
    }

    /// Resolve the current phase. Keeping this in one place lets tests
    /// pin the exact transitions (e.g. "typing → empty only after the
    /// debounced echo settles").
    private var phase: BodyPhase {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty, !listsBeforeTyping || (!isLoading && results.isEmpty) { return .recent }
        // The last results stay up, dimmed, until the next answer: grey rows only where there is nothing to keep.
        if !results.isEmpty { return .results }
        if isLoading { return .typing }
        // After the debounce echo catches up, an empty result set is genuinely empty; before it catches up, keep
        // shimmering so the user doesn't see an empty-result flash on every keystroke.
        if debouncedQuery == query { return .empty }
        return .typing
    }

    // MARK: - Phases

    private func resultsSection(opensBeside: Bool) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(spacing: Spacing.s0) {
                    SearchResultRows(columns: resultColumns) {
                        ForEach(results, id: \.self) { result in
                            row(result)
                                .environment(\.searchResultOpener, opensBeside ? opener(ownResult: result) : nil)
                                .modifier(SearchListKeyPlace(result: result, keys: keys))
                        }
                    }
                    .scrollTargetLayout(isEnabled: topResult != nil)
                    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { keys.width = $0 }
                    if let resultsFooter {
                        resultsFooter
                    }
                }
                .dimmed(whileSearching: isLoading)
                // While the field has the keyboard, a tap only closes it (founder request 2026-10-29); tap again to open.
                .closesKeyboardFirst(fieldFocused && !(tookCursorOverList && query.isEmpty))
            }
            .modifier(SearchListTopResult(topResult: topResult))
            .scrollDismissesKeyboard(.immediately)
            .background(Theme.Color.appBg)
            .accessibilityIdentifier("searchListResults")
            .task { await returnToTopResult(proxy) }
            // New words are read from their first result, not from where the last ones were scrolled to.
            .onChange(of: query) { if let first = results.first { proxy.scrollTo(first, anchor: .top) } }
            .background { keyButtons(opensBeside: opensBeside, proxy: proxy) }
        }
    }

    @ViewBuilder private func keyButtons(opensBeside: Bool, proxy: ScrollViewProxy) -> some View {
        if let openFromKeys {
            SearchListKeyButtons(
                keys: keys,
                results: results,
                columns: resultColumns,
                opened: opensBeside ? results.first { openedResult?.id == beside?.id($0) } : nil,
                // The opened result covers the others in a narrow window: the keys are its own.
                isOn: opensBeside || openedResult == nil,
                proxy: proxy
            ) { result in
                if !(opensBeside && openBeside(result)) { openFromKeys(result) }
            }
        }
    }

    /// ↓ in the field.
    private func goToResults() -> KeyPress.Result {
        guard openFromKeys != nil, WideLayout.isBigScreen, phase == .results, let first = results.first,
              TextEditingState.arrowMayLeaveField(keysRest: keysRest) else { return .ignored }
        fieldFocused = false
        keys.row = first
        return .handled
    }

    /// A caller's kept list goes back to its top result once this screen's
    /// rows have laid out.
    private func returnToTopResult(_ proxy: ScrollViewProxy) async {
        guard let result = returnTopResult else { return }
        returnTopResult = nil
        for delayMs: UInt64 in [16, 120] {
            try? await Task.sleep(nanoseconds: delayMs * 1_000_000)
            guard !Task.isCancelled else { return }
            proxy.scrollTo(result, anchor: .top)
        }
    }

    private var emptySection: some View {
        EmptyState(
            icon: emptyState.icon,
            headline: emptyState.headline,
            subcopy: emptyState.subcopy,
            cta: tryAgain.map { again in EmptyState.CTA(title: "Try again") { await MainActor.run { again() } } }
        )
        .accessibilityIdentifier("searchListEmpty")
    }
}

// MARK: - The result open beside the results

private extension SearchListShell {
    /// What `opensBeside` was given.
    struct Beside {
        let placeholder: String
        let searchFailed: Bool
        let id: (Result) -> AnyHashable
        let onItemChanged: @MainActor () async -> Void
        let detail: @MainActor (Result) -> AnyView?
    }

    /// The result open beside the results.
    var openedResult: SearchListOpened<Result>? {
        openItem.item
    }

    func resultsBesideDetail(_ beside: Beside) -> some View {
        ListBesideDetail(
            opened: $openItem.opened,
            onItemChanged: { openedItemChanged(beside) },
            onItemClosed: { openItem.close() },
            // The bar goes with the results: the field stays over them, not across the window.
            list: { isBeside in
                searchColumn(opensBeside: isBeside)
                    // The open item covers the field in a narrower window: its keyboard goes too.
                    .onChange(of: isBeside) { if !isBeside, openedResult != nil { fieldFocused = false } }
            },
            detail: { opened in beside.detail(opened.result) ?? AnyView(besideNote(beside.placeholder)) },
            placeholder: { besideNote(hasResults ? beside.placeholder : "What you find opens here.") }
        )
        .asksBeforeTypedWordsGo(from: $openItem, leave: onCancel)
        .onChange(of: SearchListReadResults(ids: readResultIDs(beside), change: readChange)) { before, now in
            guard let ids = now.ids else { return }
            let changeIsRead = openedChange != nil && openedChange == now.change
            if ids != before.ids || changeIsRead { closeOpenedResultOnceGone(from: ids) }
            // Still found: nothing to let pass.
            if changeIsRead { openedChange = nil }
        }
        .onChange(of: query) {
            // Another search closes an item it doesn't find, though its own change had left it open.
            openedChange = nil
            if let ids = readResultIDs(beside) { closeOpenedResultOnceGone(from: ids) }
        }
        .onChange(of: phase) { before, now in keepHadResults(before: before, now: now) }
    }

    /// Something to pick, or there was until the results being read now: the note stays the same from letter to letter.
    private var hasResults: Bool {
        phase == .results || (phase == .typing && hadResults)
    }

    /// Results stay "there" while the next ones are read.
    private func keepHadResults(before: BodyPhase, now: BodyPhase) {
        switch now {
        case .results: hadResults = true
        case .typing: hadResults = hadResults || before == .results
        case .recent, .empty: hadResults = false
        }
    }

    func opener(ownResult: Result) -> SearchResultOpener {
        SearchResultOpener(
            open: { any in (any.base as? Result).map(openBeside) ?? false },
            openOwn: { openBeside(ownResult) },
            isOpen: openedResult.map { $0.id == beside?.id(ownResult) } ?? false
        )
    }

    /// Opens a result beside the results when the screen has a view for it, or asks first (`openItem`); false for one that
    /// pushes as before.
    func openBeside(_ result: Result) -> Bool {
        guard let beside, beside.detail(result) != nil else { return false }
        openItem.show(SearchListOpened(result: result, id: beside.id(result)))
        keys.row = nil
        fieldFocused = false
        return true
    }

    /// The ids the last search found; nil while there is no answer to go by: results being read, no word, or a search
    /// that failed.
    func readResultIDs(_ beside: Beside) -> [AnyHashable]? {
        switch phase {
        case .results: isLoading ? nil : results.map(beside.id)
        case .empty: beside.searchFailed ? nil : []
        case .recent, .typing: nil
        }
    }

    /// The open result closes when a search (or a filter) no longer finds it. It stays while the results are read, while
    /// words typed in it weren't sent, and when its own change took it out of them, until the next search.
    func closeOpenedResultOnceGone(from ids: [AnyHashable]) {
        guard let id = openedResult?.id, !ids.contains(id), !openItem.hasChanges else { return }
        if openedChange?.id == id {
            openedChange = nil
        } else {
            openItem.close()
        }
    }

    /// The open result changed from its own screen, or closed itself: the results are read again.
    func openedItemChanged(_ beside: Beside) {
        let change = openedResult.map { SearchListOpenedChange(id: $0.id) }
        openedChange = change
        Task {
            await beside.onItemChanged()
            // The shell held here still has the results from before: the screen looks at the new ones (`SearchListReadResults`).
            readChange = change
        }
    }

    func besideNote(_ text: String) -> some View {
        BesideListNote(icon: .search, line: text, identifier: "searchListBesidePlaceholder")
    }
}
