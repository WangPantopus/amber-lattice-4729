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
    /// The result at the top of the list, kept by a caller whose search
    /// outlives this screen: the rebuilt list opens there, not at its top.
    private let topResult: Binding<Result?>?
    /// `topResult` as this screen was made, before its own first layout
    /// moves it: where the rebuilt list goes back to.
    @State private var returnTopResult: Result?
    /// The opened result's view beside the results on a big screen, nil for a result that pushes as before
    /// (`opensBeside`).
    private var besideDetail: (@MainActor (Result) -> AnyView?)?
    private var besidePlaceholder = ""
    /// The result open beside the results.
    @State private var openedResult: Result?

    /// 250ms-debounced echo of `query`. The shell uses this to gate
    /// the transition from "typing-shimmer" to "show empty" so the user
    /// doesn't see an empty-result flash on every keystroke.
    @State private var debouncedQuery: String = ""
    @FocusState private var fieldFocused: Bool
    /// The field takes the keyboard when the search opens, not again on the
    /// way back from a result (it came back by itself, founder report 2026-10-29).
    @State private var focusedOnOpen = false

    public init(
        placeholder: String,
        query: Binding<String>,
        results: [Result],
        isLoading: Bool,
        recentQueries: [String] = [],
        onRecentTap: @escaping (String) -> Void = { _ in },
        filters: AnyView? = nil,
        emptyState: EmptyStateContent,
        focusesOnOpen: Bool = true,
        topResult: Binding<Result?>? = nil,
        @ViewBuilder row: @escaping (Result) -> Row,
        onCancel: @escaping () -> Void
    ) {
        self.focusesOnOpen = focusesOnOpen
        self.topResult = topResult
        _returnTopResult = State(initialValue: topResult?.wrappedValue)
        self.placeholder = placeholder
        _query = query
        self.results = results
        self.isLoading = isLoading
        self.recentQueries = recentQueries
        self.onRecentTap = onRecentTap
        self.filters = filters
        self.emptyState = emptyState
        self.row = row
        self.onCancel = onCancel
    }

    /// On a big screen wide enough, the results keep a column and a result opens beside them (`ListBesideDetail`) with
    /// the view `detail` gives for it. Rows open it by asking `@Environment(\.searchResultOpener)` first:
    /// `if opener?(result) != true { push(result) }`; where it is nil (phones, narrow windows) they push as before.
    public func opensBeside(
        placeholder: String = "Pick a result to see it here.",
        _ detail: @escaping @MainActor (Result) -> AnyView?
    ) -> Self {
        var copy = self
        copy.besideDetail = detail
        copy.besidePlaceholder = placeholder
        return copy
    }

    public var body: some View {
        VStack(spacing: Spacing.s0) {
            header
            Divider().background(Theme.Color.appBorderSubtle).topBarSpansWindow()
            if let filters {
                filters
            }
            if let besideDetail {
                ListBesideDetail(
                    opened: $openedResult,
                    list: { beside in phaseBody.environment(\.searchResultOpener, beside ? opener(besideDetail) : nil) },
                    detail: { result in besideDetail(result) ?? AnyView(besidePlaceholderView) },
                    placeholder: { besidePlaceholderView }
                )
                // A new search that drops the open result closes it.
                .onChange(of: results) { _, now in
                    if let opened = openedResult, !now.contains(opened) { openedResult = nil }
                }
            } else {
                phaseBody
            }
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("searchListShell")
        .task(id: query) {
            // Wait 250ms before promoting the live `query` into the
            // debounced echo. If the user keeps typing, `task(id:)`
            // cancels the prior task before `Task.sleep` returns —
            // the cancellation throws and `try?` swallows it.
            try? await Task.sleep(nanoseconds: 250_000_000)
            debouncedQuery = query
        }
        .onAppear {
            guard focusesOnOpen, !focusedOnOpen else { return }
            focusedOnOpen = true
            fieldFocused = true
        }
    }

    /// Opens a result beside the results when the screen has a view for it.
    private func opener(_ detail: @escaping @MainActor (Result) -> AnyView?) -> SearchResultOpener {
        SearchResultOpener { any in
            guard let result = any.base as? Result, detail(result) != nil else { return false }
            openedResult = result
            return true
        }
    }

    private var besidePlaceholderView: some View {
        Text(besidePlaceholder)
            .font(.system(size: 15))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .multilineTextAlignment(.center)
            .padding(Spacing.s6)
            .accessibilityIdentifier("searchListBesidePlaceholder")
    }

    // MARK: - Header (cancel + search field + clear)

    private var header: some View {
        HStack(spacing: Spacing.s2) {
            Button(action: onCancel) {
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
                    .submitLabel(.search)
                    .focused($fieldFocused)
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
        if trimmed.isEmpty { return .recent }
        if isLoading { return .typing }
        if !results.isEmpty { return .results }
        // After the debounce echo catches up, an empty result set is
        // genuinely empty; before it catches up, keep shimmering so
        // the user doesn't see an empty-result flash on every keystroke.
        if debouncedQuery == query { return .empty }
        return .typing
    }

    @ViewBuilder private var phaseBody: some View {
        switch phase {
        case .recent: recentSection
        case .typing: shimmerSection
        case .results: resultsSection
        case .empty: emptySection
        }
    }

    // MARK: - Phases

    private var recentSection: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                if !recentQueries.isEmpty {
                    Text("Recent", style: .overline)
                        .foregroundStyle(Theme.Color.appTextMuted)
                        .padding(.horizontal, Spacing.s4)
                        .padding(.top, Spacing.s4)
                        .padding(.bottom, Spacing.s2)
                        .accessibilityAddTraits(.isHeader)
                    ForEach(Array(recentQueries.enumerated()), id: \.offset) { _, entry in
                        Button { onRecentTap(entry) } label: {
                            HStack(spacing: Spacing.s3) {
                                Icon(.history, size: 18, color: Theme.Color.appTextSecondary)
                                Text(entry)
                                    .pantopusTextStyle(.body)
                                    .foregroundStyle(Theme.Color.appText)
                                Spacer(minLength: Spacing.s0)
                            }
                            .padding(.horizontal, Spacing.s4)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                            .pointerRowHover()
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Search for \(entry)")
                        .accessibilityIdentifier("searchListRecent.\(entry)")
                        Divider()
                            .background(Theme.Color.appBorderSubtle)
                            .padding(.leading, Spacing.s4 + 18 + Spacing.s3)
                    }
                }
            }
        }
        .scrollDismissesKeyboard(.immediately)
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("searchListRecentSection")
    }

    private var shimmerSection: some View {
        ScrollView {
            VStack(spacing: Spacing.s3) {
                ForEach(0..<6, id: \.self) { _ in
                    HStack(spacing: Spacing.s3) {
                        Shimmer(width: 40, height: 40, cornerRadius: Radii.pill)
                        VStack(alignment: .leading, spacing: Spacing.s1) {
                            Shimmer(width: 180, height: 14)
                            Shimmer(width: 120, height: 12)
                        }
                        Spacer()
                    }
                    .padding(Spacing.s3)
                    .background(Theme.Color.appSurface)
                    .clipShape(RoundedRectangle(cornerRadius: Radii.md))
                }
            }
            .padding(Spacing.s4)
        }
        .background(Theme.Color.appBg)
        .accessibilityIdentifier("searchListShimmer")
    }

    private var resultsSection: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(spacing: Spacing.s0) {
                    ForEach(results, id: \.self) { result in
                        row(result)
                    }
                }
                .scrollTargetLayout(isEnabled: topResult != nil)
                // While the field has the keyboard, a tap on the results only
                // closes it (founder request 2026-10-29); tap again to open one.
                .closesKeyboardFirst(fieldFocused)
            }
            .modifier(SearchListTopResult(topResult: topResult))
            .scrollDismissesKeyboard(.immediately)
            .background(Theme.Color.appBg)
            .accessibilityIdentifier("searchListResults")
            .task { await returnToTopResult(proxy) }
        }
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
            subcopy: emptyState.subcopy
        )
        .accessibilityIdentifier("searchListEmpty")
    }
}

/// Keeps the results list's place in the caller's `topResult`, when it has one.
private struct SearchListTopResult<Result: Hashable>: ViewModifier {
    let topResult: Binding<Result?>?

    func body(content: Content) -> some View {
        if let topResult {
            content.scrollPosition(id: topResult, anchor: .top)
        } else {
            content
        }
    }
}

/// Opens a search result beside the results (`SearchListShell.opensBeside`): true when it did, false when the row
/// should push as before.
public struct SearchResultOpener {
    let open: @MainActor (AnyHashable) -> Bool

    @MainActor
    public func callAsFunction(_ result: some Hashable) -> Bool {
        open(AnyHashable(result))
    }
}

public extension EnvironmentValues {
    /// Set while a search's results have the opened result beside them: a row asks it before pushing.
    @Entry var searchResultOpener: SearchResultOpener?
}

// MARK: - iPad: a field in a bar that spans the window

extension View {
    /// For a field (or switch) in a screen's top bar that runs the window's width on an iPad (`topBarSpansWindow()`):
    /// it keeps the width it had in the reading column, so it stays over the content while the bar's buttons go to the
    /// window's corners. `besides`: what the bar's other items, gaps and margins take beside it in the column. Centered
    /// in the room the bar leaves it, which puts it where it was. On a screen that has the window's width it is no wider
    /// than the column. Elsewhere (a phone, a sheet) nothing changes.
    func keepsColumnWidthInSpanningBar(besides: CGFloat, alignment: Alignment = .center) -> some View {
        modifier(ColumnWidthInSpanningBar(besides: besides, alignment: alignment))
    }
}

private struct ColumnWidthInSpanningBar: ViewModifier {
    let besides: CGFloat
    let alignment: Alignment
    @Environment(\.readableColumnInsets) private var insets
    @Environment(\.readableColumnWidth) private var columnWidth

    func body(content: Content) -> some View {
        let width = width
        // By value, so a page that widens as its results come (`WideColumns` on the open Duo) keeps the field, its
        // keyboard with it.
        content
            .frame(maxWidth: width == nil ? nil : .infinity, alignment: alignment)
            .frame(maxWidth: width)
            .frame(maxWidth: width == nil ? nil : .infinity)
    }

    /// The width it had in the column; on a page that takes the window's whole width, the column's at most.
    private var width: CGFloat? {
        let inColumn = insets.leading > 0 || insets.trailing > 0
        let column = inColumn ? insets.column.width : (WideLayout.isBigScreen ? columnWidth : .infinity)
        guard column.isFinite, column > besides else { return nil }
        return column - besides
    }
}
