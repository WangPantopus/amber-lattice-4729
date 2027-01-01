//
//  ListOfRowsView.swift
//  Pantopus
//
//  Renderer for the List-of-Rows archetype. Concrete screens point it at
//  an `ObservableObject`-style data source and do nothing else.
//
//  T5.0 — extended additively. Original render path (icon-leading +
//  chevron/chip-trailing, no body/chips/footer/highlight) is unchanged
//  pixel-for-pixel. New row affordances are opt-in via new optional
//  fields on `RowModel` and new cases on `RowLeading` / `RowTrailing`.
//

import SwiftUI

// swiftlint:disable file_length

// MARK: - Shell

/// The row open beside the list, the same row while its id is.
struct OpenedRow: Hashable {
    let row: RowModel

    var id: String {
        row.id
    }

    static func == (lhs: OpenedRow, rhs: OpenedRow) -> Bool {
        lhs.id == rhs.id
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(id)
    }
}

/// Where the open row was last seen: it tells a row that has left the list from one on a page not read again yet.
private struct OpenedRowPlace {
    /// The row right before it, and the rows after it.
    private let previous: String?
    private let next: Set<String>
    /// The tab, chip and search the rows were read for.
    let filter: [String?]

    init?(of id: String, in ids: [String], filter: [String?]) {
        guard let index = ids.firstIndex(of: id) else { return nil }
        previous = index > 0 ? ids[index - 1] : nil
        next = Set(ids[(index + 1)...])
        self.filter = filter
    }

    /// Whether `ids`, the same rows started over from the first page, stop before this place: none of the rows after it
    /// is there, and no other row has come after the one before it.
    func isBeyond(_ ids: [String]) -> Bool {
        guard next.isDisjoint(with: ids) else { return false }
        guard let previous, ids.contains(previous) else { return true }
        return ids.last == previous
    }
}

/// The open row changed from its own screen. A later change, of the same row too, is another one.
private struct OpenedRowChange: Equatable {
    let rowID: String
    private let token = UUID()
}

/// List-of-rows shell.
///
/// T6.4c — extended additively with a `customHeader` view-builder slot.
/// The shell renders the slot between the chrome (search / chip / tab
/// strip) and the state body. The slot is generic over a `Header: View`
/// so concrete screens can hand the shell arbitrary feature-local chrome
/// without leaking that view's type into the shell. The Home calendar's
/// `MonthStripHeader` is the only consumer today; every existing call
/// site keeps compiling because the convenience init below defaults
/// `Header` to `EmptyView`.
public struct ListOfRowsView<DataSource: ListOfRowsDataSource, Header: View>: View {
    @Bindable private var dataSource: DataSource
    private let customHeader: Header
    /// Rows or the empty state have shown on this screen. After that a data
    /// source's `load()` (the first-appear call) usually returns at once, so
    /// Try again on a later failure refreshes instead, as pull-to-refresh
    /// would: the error banner replaces the list and its pull-to-refresh.
    @State private var hasShownContent = false
    /// The search bar has the keyboard: a tap on the rows only closes it.
    @FocusState private var searchFocused: Bool
    /// Kept alive behind another page: the keys are that page's.
    @Environment(\.isHiddenSubTab) private var isHiddenSubTab
    /// A screen's own view for a row, nil for the shell's (`rowContent(_:)`).
    private var rowOverride: (@MainActor (RowModel) -> AnyView?)?
    /// What a row's own buttons open, pointing at them (`rowDialogs(_:)`).
    private var rowDialogs: (@MainActor (RowModel) -> AnyView)?
    /// A screen's own words or button under the empty state's, nil for none (`underEmptyNote(_:)`).
    private var underEmptyNote: (@MainActor () -> AnyView)?
    /// The opened row's view beside the list on a big screen, nil for a row that pushes as before (`opensBeside`).
    private var besideDetail: (@MainActor (RowModel) -> AnyView?)?
    /// What shows beside the list while nothing is open.
    private var besidePlaceholder = ""
    /// A screen's own note there, nil for the shell's (`besideNote(_:)`).
    private var ownNote: (@MainActor (@escaping @MainActor (RowModel) -> Void) -> BesideListNote?)?
    /// The icon over it; nil for the rows' own.
    private var besideIcon: PantopusIcon?
    /// Its tabs' counts show there too.
    private var besideShowsCounts = true
    /// A list's only row opens beside it by itself, once.
    private var besideOpensOnlyRow = false
    /// It did, or there was more than one to pick from.
    @State private var isPastOnlyRow = false
    /// The list has had a row since it was opened.
    @State private var hasHadRows = false
    /// Its last result had none; kept while it reads again.
    @State private var hadNone = false
    /// Reading by way of this page: opened, come back to, pulled down.
    @State private var isReading = true
    /// Its first read is over: what it has beside it is known.
    @State private var hasRead = false
    /// The numbers and the button beside the list as they last were, shown while it reads: some lists let go of theirs
    /// meanwhile (Bills and Maintenance ask for the person's rights again, Household tasks starts anew on every way back).
    @State private var noteCounts: [BesideListNote.Count] = []
    @State private var noteFAB: FABAction?
    /// The rows' own icon, kept while another tab's rows are read.
    @State private var rowsIcon: PantopusIcon?
    /// The row open beside the list. Another one asks first while words typed in it weren't sent.
    @State private var openItem = BesideForm<OpenedRow>()
    /// Where the open row was last seen in the rows.
    @State private var openedPlace: OpenedRowPlace?
    /// The open row, just changed from its own screen: when that takes it out of the rows, it stays open this once.
    @State private var openedChange: OpenedRowChange?

    /// Full init — provide a custom header view that renders between the
    /// chrome strip (search / chip / tab) and the state body.
    public init(
        dataSource: DataSource,
        @ViewBuilder customHeader: () -> Header
    ) {
        self.dataSource = dataSource
        self.customHeader = customHeader()
    }

    /// Draws a flat section's row with the screen's own view where `build` returns one (My posts draws each post
    /// as its Pulse card); the shell's row otherwise. Tabs, paging, the empty and error states stay the shell's.
    public func rowContent(_ build: @escaping @MainActor (RowModel) -> AnyView?) -> Self {
        var copy = self
        copy.rowOverride = build
        return copy
    }

    /// The dialogs a row opens (what its ··· offers, "Delete this?"), on a clear view behind the button that asks, which
    /// they point at (`RowView.dialogSpot`). Each row draws its own: open them only for the row they are given
    /// (`DialogPlace.button(row.id)`).
    func rowDialogs(_ dialogs: @escaping @MainActor (RowModel) -> AnyView) -> Self {
        var copy = self
        copy.rowDialogs = dialogs
        return copy
    }

    /// On a big screen wide enough, the list keeps a column and a tapped row opens beside it (`ListBesideDetail`)
    /// with the view `detail` gives for it; a row it gives none for pushes as before. Phones, the closed Duo and narrow
    /// windows keep the list alone and push. `placeholder` shows beside the list while nothing is open, unless the list
    /// couldn't be read, with its tabs' counts and its + action (`BesideListNote`); `icon` stands over it, the first row's
    /// own if nil; `showsCounts` false leaves the counts out, for tabs that count only the rows read so far. A list that
    /// never had a row keeps the screen to itself, while it reads again too. `opensOnlyRow`: where the whole list is one
    /// row, it opens beside it by itself, once, instead of asking to pick it. The opened view is told
    /// `\.isOpenedBesideList`, so a screen there hides its own Back.
    public func opensBeside(
        placeholder: String = "Pick one to see it here.",
        icon: PantopusIcon? = nil,
        showsCounts: Bool = true,
        opensOnlyRow: Bool = false,
        _ detail: @escaping @MainActor (RowModel) -> AnyView?
    ) -> Self {
        var copy = self
        copy.besideIcon = icon
        copy.besideShowsCounts = showsCounts
        copy.besideOpensOnlyRow = opensOnlyRow
        copy.besideDetail = detail
        copy.besidePlaceholder = placeholder
        return copy
    }

    public var body: some View {
        Group {
            if let besideDetail {
                ListBesideDetail(
                    opened: $openItem.opened,
                    hasRows: hasNote,
                    isNew: isNew,
                    onItemChanged: { openedItemChanged() },
                    onItemClosed: { openItem.close() },
                    list: { beside in
                        listColumn(besideTap: openingTap(beside: beside))
                            .onChange(of: beside ? onlyRow?.id : nil, initial: true) { _, id in
                                if id != nil { openOnlyRow() }
                            }
                    },
                    detail: { opened in
                        besideDetail(opened.row) ?? AnyView(besidePlaceholderView)
                    },
                    placeholder: { besidePlaceholderView }
                )
                .asksBeforeTypedWordsGo(from: $openItem)
                .onChange(of: openedRow) { _, row in
                    openedPlace = row.flatMap { OpenedRowPlace(of: $0.id, in: loadedRowIDs ?? [], filter: rowFilter) }
                }
                .onChange(of: BesideListNote.rowIcon(of: dataSource.state), initial: true) { _, icon in
                    if let icon { rowsIcon = icon }
                }
                .onChange(of: hasRows, initial: true) { _, hasRows in
                    guard let hasRows else { return }
                    hadNone = !hasRows
                    if hasRows { hasHadRows = true }
                }
                .onChange(of: BesideListNote.counts(of: dataSource), initial: true) { _, counts in
                    if !counts.isEmpty { noteCounts = counts }
                    if counts.contains(where: { $0.value > 0 }) { hasHadRows = true }
                }
                .onChange(of: dataSource.fab?.accessibilityLabel, initial: true) { keepFAB() }
                .onChange(of: loadedRowIDs, initial: true) { _, ids in
                    if let ids, ids.count > 1 { isPastOnlyRow = true }
                    if let ids { closeOpenedRowOnceGone(from: ids) }
                }
                .onChange(of: rowFilter) {
                    // From one empty tab to another the rows' ids don't change.
                    if let ids = loadedRowIDs, ids.isEmpty { closeOpenedRowOnceGone(from: ids) }
                }
            } else {
                listColumn(besideTap: nil)
            }
        }
        .accessibilityIdentifier("listOfRowsContainer")
        .navigationTitle(dataSource.topBarSubtitle == nil ? dataSource.title : "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let subtitle = dataSource.topBarSubtitle {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 2) {
                        Text(dataSource.title)
                            .font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                            .accessibilityAddTraits(.isHeader)
                        Text(subtitle)
                            .font(.system(size: 11))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("listOfRowsTopBarTitle")
                }
            }
            if let action = dataSource.topBarAction {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(action: action.handler) {
                        if let label = action.label {
                            Text(label)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundStyle(
                                    action.isEnabled
                                        ? Theme.Color.primaryInk
                                        : Theme.Color.appTextMuted
                                )
                        } else {
                            Icon(
                                action.icon,
                                size: 22,
                                color: action.isEnabled
                                    ? Theme.Color.appText
                                    : Theme.Color.appTextMuted
                            )
                            .overlay(alignment: .topTrailing) {
                                if let count = action.badgeCount, count > 0 {
                                    TopBarActionBadge(count: count)
                                        .offset(x: 7, y: -7)
                                }
                            }
                        }
                    }
                    .disabled(!action.isEnabled)
                    .accessibilityLabel(action.accessibilityLabel)
                    .accessibilityIdentifier("listOfRowsTopBarAction")
                    .background { action.dialogs?() }
                }
            }
        }
        .task { await reading { await dataSource.load() } }
        .refreshFailureToast(Binding(
            get: { dataSource.refreshFailureMessage },
            set: { dataSource.refreshFailureMessage = $0 }
        ))
    }

    /// The list, its strips and its button. `besideTap` opens a tapped row beside the list (a big screen), nil where a
    /// tap does what the row says.
    private func listColumn(besideTap: (@MainActor (RowModel) -> Bool)?) -> some View {
        ZStack(alignment: .bottomTrailing) {
            VStack(spacing: Spacing.s0) {
                // On an iPad the strips' lines run the window's width under the system bar, as their bands do; the
                // field, chips and tabs stay over the rows in the reading column.
                if let searchBar = dataSource.searchBar {
                    SearchBarRow(config: searchBar, focus: $searchFocused)
                        .readableWidth()
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .besideFold()
                        .background(Theme.Color.appSurface)
                    Divider().background(Theme.Color.appBorderSubtle).topBarSpansWindow()
                }
                if let chipStrip = dataSource.chipStrip {
                    ChipStripRow(config: chipStrip)
                    Divider().background(Theme.Color.appBorderSubtle).topBarSpansWindow()
                } else if !dataSource.tabs.isEmpty {
                    TabStrip(
                        tabs: dataSource.tabs,
                        selected: $dataSource.selectedTab
                    )
                    // Half folded like a book, the tabs keep to the larger side of the fold and scroll there, as
                    // on a phone, instead of putting a tab on the crease (Members' Audit Log).
                    .besideFold()
                    .background(Theme.Color.appSurface)
                    Divider().background(Theme.Color.appBorderSubtle).topBarSpansWindow()
                }
                customHeader
                stateBody(besideTap: besideTap)
            }
            if let fab = dataSource.fab {
                FABButton(action: fab)
                    .padding(Spacing.s4)
            }
        }
        // Not while the opened row covers the list in a narrow window: its search bar isn't seen.
        .offersKeys(search: besideTap != nil || openedRow == nil ? searchKey : nil)
    }

    /// The row open beside the list.
    private var openedRow: OpenedRow? {
        openItem.item
    }

    /// The ids of the rows the list shows now, none when it is empty; nil while it loads or after it failed to.
    private var loadedRowIDs: [String]? {
        switch dataSource.state {
        case let .loaded(sections, _): sections.flatMap { $0.rows.map(\.id) }
        case .empty: []
        case .loading, .error: nil
        }
    }

    /// ⌘F types in the list's own search bar.
    private var searchKey: AppCommandAction? {
        guard dataSource.searchBar != nil, !isHiddenSubTab else { return nil }
        return AppCommandAction(title: "Search \(dataSource.title)") { searchFocused = true }
    }

    /// The tab, chip and search the list shows its rows for.
    private var rowFilter: [String?] {
        [dataSource.selectedTab, dataSource.chipStrip?.selectedId, dataSource.searchBar?.text]
    }

    /// The opened row closes when it leaves the list (another tab or chip, a search, a refresh that dropped it), so the
    /// right side doesn't show an item the list has let go. It stays while the list reads its rows again (coming back
    /// from a form pushed over both) or failed to, when its own change took it out of them, when they start over from the
    /// first page and it was on a later one, and while words typed in it weren't sent.
    private func closeOpenedRowOnceGone(from ids: [String]) {
        guard let id = openedRow?.id else { return }
        if let place = OpenedRowPlace(of: id, in: ids, filter: rowFilter) {
            openedPlace = place
        } else if openItem.hasChanges {
            return
        } else if openedPlace?.filter != rowFilter {
            // Another tab, chip or search, which doesn't have it.
            openedChange = nil
            openItem.close()
        } else if openedChange?.rowID == id {
            openedChange = nil
        } else if case .loaded(_, hasMore: true) = dataSource.state, openedPlace?.isBeyond(ids) == true {
            return
        } else {
            openItem.close()
        }
    }

    /// The open item changed from its own screen, or closed itself: the rows are read again. A bill paid while "Upcoming"
    /// shows leaves those rows and stays open, as paid; the next tab or search closes it.
    private func openedItemChanged() {
        let change = openedRow.map { OpenedRowChange(rowID: $0.id) }
        let before = loadedRowIDs
        openedChange = change
        Task {
            await reading { await dataSource.refresh() }
            // Still in the rows, or out of them since an earlier change: nothing to let pass. (A change made meanwhile
            // has its own.)
            guard let change, openedChange == change, let after = loadedRowIDs else { return }
            if after.contains(change.rowID) || after == before { openedChange = nil }
        }
    }

    /// The tap that opens a row beside the list, while the list has the item beside it.
    private func openingTap(beside: Bool) -> (@MainActor (RowModel) -> Bool)? {
        guard beside else { return nil }
        return { row in openBeside(row) }
    }

    /// Opens `row` beside the list when the screen has a view for it, or asks first (`openItem`); false for a row that pushes
    /// as before.
    private func openBeside(_ row: RowModel) -> Bool {
        guard besideDetail?(row) != nil else { return false }
        openItem.show(OpenedRow(row: row))
        return true
    }

    @ViewBuilder private func stateBody(besideTap: (@MainActor (RowModel) -> Bool)?) -> some View {
        switch dataSource.state {
        case .loading:
            LoadingRows()
        case let .loaded(sections, hasMore):
            if let notice = dataSource.staleNotice {
                RefreshNotice(text: notice) { Task { await dataSource.refresh() } }
            }
            LoadedList(
                sections: sections,
                hasMore: hasMore,
                banner: dataSource.banner,
                listingContext: dataSource.listingContext,
                monoFooter: dataSource.monoFooter,
                loadMoreError: dataSource.loadMoreError,
                onEndReached: { Task { await dataSource.loadMoreIfNeeded() } },
                onRetryLoadMore: { Task { await dataSource.retryLoadMore() } },
                onRefresh: { await reading { await dataSource.refresh() } },
                reservesFABSpace: dataSource.fab != nil,
                isTyping: searchFocused,
                rowOverride: rowOverride,
                rowDialogs: rowDialogs,
                besideTap: besideTap,
                openedRowID: besideTap == nil ? nil : openedRow?.id,
                // The opened row covers the list in a narrow window: its keys are the opened screen's.
                takesKeys: besideTap != nil || openedRow == nil
            )
            .onAppear { hasShownContent = true }
        case let .empty(content):
            emptyPage(content)
                .onAppear { hasShownContent = true }
        case let .error(message):
            ListOfRowsErrorBanner(message: message) {
                Task {
                    if hasShownContent { await dataSource.refresh() } else { await dataSource.load() }
                }
            }
        }
    }
}

// MARK: - The empty state

public extension ListOfRowsView {
    /// Puts the screen's own view under the empty state's words and button, in its place on the page (Receipts' other
    /// places to look). The list's rows and its error state don't show it.
    func underEmptyNote(_ view: @escaping @MainActor () -> AnyView) -> Self {
        var copy = self
        copy.underEmptyNote = view
        return copy
    }
}

private extension ListOfRowsView {
    func emptyPage(_ content: ListOfRowsState.EmptyContent) -> some View {
        // Scrollable and at least the full height it had, so a pull
        // refreshes an empty list too (an emptied My posts tab never
        // reloaded) and a large text size scrolls instead of clipping.
        GeometryReader { proxy in
            ScrollView(.vertical) {
                VStack(spacing: Spacing.s2) {
                    EmptyState(
                        icon: content.icon,
                        headline: content.headline,
                        subcopy: content.subcopy,
                        cta: content.ctaTitle.flatMap { title in
                            guard let handler = content.onCTA else { return nil }
                            return EmptyState.CTA(title: title) { await MainActor.run { handler() } }
                        },
                        tint: content.tint ?? Theme.Color.personalBg,
                        accent: content.accent ?? Theme.Color.primary600
                    )
                    // It fills the height offered: with something under it, only its own, so the two stand together.
                    .fixedSize(horizontal: false, vertical: underEmptyNote != nil)
                    if let underEmptyNote {
                        underEmptyNote()
                    }
                }
                .readableWidth()
                // Beside the iPhone Duo's fold, above the floating button as the loaded list keeps clear of it.
                .centeredClearOfFold(
                    minHeight: proxy.size.height,
                    bottomClearance: dataSource.fab == nil ? 0 : Spacing.s16 + Spacing.s5
                )
                .closesKeyboardFirst(searchFocused)
            }
            .refreshable { await reading { await dataSource.refresh() } }
        }
        // The empty state's own background stops at the scroll view;
        // this one reaches under the tab bar, as it did before.
        .background(Theme.Color.appBg)
    }
}

private extension ListOfRowsView {
    /// The one row there is, in every tab and without a search, for a list that opens it by itself.
    var onlyRow: RowModel? {
        guard besideOpensOnlyRow, !isPastOnlyRow, dataSource.searchBar?.text.isEmpty != false,
              case let .loaded(sections, hasMore: false) = dataSource.state,
              !dataSource.tabs.contains(where: { $0.id != dataSource.selectedTab && ($0.count ?? 0) > 0 })
        else { return nil }
        let rows = sections.flatMap(\.rows)
        return rows.count == 1 ? rows.first : nil
    }

    func openOnlyRow() {
        guard let row = onlyRow else { return }
        // Also when it is open already (from a link): once the person closes it, it doesn't open again by itself.
        isPastOnlyRow = true
        guard openedRow == nil else { return }
        _ = openBeside(row)
    }
}

// MARK: - Beside the list

extension ListOfRowsView {
    /// Beside the list while nothing is open, a note of the screen's own: what waits first, with a button that opens it
    /// (after `opensBeside`). It is handed what a tap on a row does: opens it beside the list, or what the row says where
    /// the screen has no view for it. Nil for the shell's note. Take what it names from the rows there were last, so it
    /// doesn't change while they are read again.
    func besideNote(
        _ note: @escaping @MainActor (_ open: @escaping @MainActor (RowModel) -> Void) -> BesideListNote?
    ) -> Self {
        var copy = self
        copy.ownNote = note
        return copy
    }
}

private extension ListOfRowsView {
    /// Whether its last result has rows: not when it is empty, or couldn't be read and never had any. Nil while it reads.
    var hasRows: Bool? {
        switch dataSource.state {
        case .loading: nil
        case .loaded: true
        case .empty: false
        case .error: hasHadRows
        }
    }

    /// No rows by its last result, which holds while it reads again.
    var isEmpty: Bool {
        !(hasRows ?? !hadNone)
    }

    /// Never a row to open so far, in the other tabs either: empty, not read, or reading again. Its first row brings the
    /// two sides, for good. (The first read stands on two sides: most lists have rows.)
    var isNew: Bool {
        isEmpty && !hasHadRows && !BesideListNote.counts(of: dataSource).contains { $0.value > 0 }
    }

    /// The note comes with the first answer, whole (its numbers and its button would move it if they came later), and
    /// stays: beside an empty tab, while the list reads again, once the last row has gone. Not beside a list that
    /// couldn't be read.
    var hasNote: Bool {
        if case .error = dataSource.state { return false }
        return hasShownContent && (noteFAB != nil || hasRead)
    }

    var besidePlaceholderView: some View {
        let own = ownNote? { row in
            if !openBeside(row) { row.onTap() }
        }
        if let own { return own }
        let counts = BesideListNote.counts(of: dataSource)
        return BesideListNote(
            icon: besideIcon ?? rowsIcon ?? .list,
            line: isEmpty ? "What you pick opens here." : besidePlaceholder,
            counts: !besideShowsCounts ? [] : counts.isEmpty && reads ? noteCounts : counts,
            fab: dataSource.fab ?? (reads ? noteFAB : nil)
        )
    }

    /// Reading, or not read yet: the note keeps what it said.
    var reads: Bool {
        isReading || loadedRowIDs == nil
    }

    /// The + the note keeps while it reads is the one it had: none in a tab without one (Members' Requests, Audit Log).
    func keepFAB() {
        if dataSource.fab != nil || !reads { noteFAB = dataSource.fab }
    }

    /// Reads, while the note keeps what it says. A read cut short by leaving the page settles nothing: it reads again
    /// on the way back.
    func reading(_ read: @MainActor () async -> Void) async {
        isReading = true
        await read()
        isReading = false
        guard !Task.isCancelled else { return }
        hasRead = true
        keepFAB()
    }
}

/// Convenience init for the common case where no custom header is
/// needed. Preserves the pre-T6.4c call-site shape — every existing
/// `ListOfRowsView(dataSource: …)` site compiles unchanged because
/// Swift infers `Header == EmptyView` from this overload.
public extension ListOfRowsView where Header == EmptyView {
    init(dataSource: DataSource) {
        self.init(dataSource: dataSource) {
            EmptyView()
        }
    }
}

// MARK: - Top-bar action badge

/// Small count badge rendered over a top-bar icon action (e.g. the
/// active-filter count on the Discover surfaces' `sliders-horizontal`
/// button). Hidden by the call site when the count is `nil` / `0`.
private struct TopBarActionBadge: View {
    let count: Int

    var body: some View {
        Text("\(count)")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(Theme.Color.appTextInverse)
            .padding(.horizontal, Spacing.s1)
            .frame(minWidth: 16, minHeight: 16)
            .background(Theme.Color.primarySolid)
            .clipShape(Capsule())
            .accessibilityHidden(true)
            .accessibilityIdentifier("listOfRowsTopBarActionBadge")
    }
}

// MARK: - Tab strip

/// The underlined tab row; also the segments of "Orders, bookings & rewards" (`ActivityHubView`).
struct TabStrip: View {
    let tabs: [ListOfRowsTab]
    @Binding var selected: String
    /// The picked tab's words and its line: Business Mode's are violet.
    var ink = Theme.Color.primaryInk
    var line = Theme.Color.primary600

    var body: some View {
        ScrollViewReader { scroller in
            strip
                // One a link opened, or past the edge at a large text size, comes into view.
                .onAppear { scroller.scrollTo(selected) }
                .onChange(of: selected) { _, now in
                    withAnimation(.easeInOut(duration: 0.2)) { scroller.scrollTo(now) }
                }
        }
    }

    private var strip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s4) {
                ForEach(tabs) { tab in
                    Button { selected = tab.id } label: {
                        VStack(spacing: Spacing.s1) {
                            HStack(spacing: Spacing.s1) {
                                Text(tab.label)
                                    .pantopusTextStyle(.small)
                                    .foregroundStyle(selected == tab.id ? ink : Theme.Color.appTextSecondary)
                                if let count = tab.count {
                                    Text("\(count)")
                                        .pantopusTextStyle(.caption)
                                        .foregroundStyle(selected == tab.id ? ink : Theme.Color.appTextMuted)
                                }
                            }
                            Rectangle()
                                .fill(selected == tab.id ? line : .clear)
                                .frame(height: 2)
                        }
                        .frame(minHeight: 44)
                        .pointerHighlightsWords()
                        .hitArea(horizontal: 8)
                    }
                    .buttonStyle(.plain)
                    .id(tab.id)
                    .accessibilityLabel(tab.count.map { "\(tab.label), \($0)" } ?? tab.label)
                    .accessibilityIdentifier("tab.\(tab.id)")
                    .accessibilityAddTraits(selected == tab.id ? [.isButton, .isSelected] : .isButton)
                }
            }
            .padding(.horizontal, Spacing.s4)
        }
        .stopsBeforeOcclusion()
    }
}

// MARK: - Search bar

private struct SearchBarRow: View {
    let config: SearchBarConfig
    let focus: FocusState<Bool>.Binding
    @State private var localText: String = ""

    var body: some View {
        HStack(spacing: Spacing.s2) {
            Icon(PantopusIcon.search, size: 16, color: Theme.Color.appTextSecondary)
                .allowsHitTesting(false)
            TextField(config.placeholder, text: Binding(
                get: { localText.isEmpty ? config.text : localText },
                set: { value in
                    localText = value
                    config.onChange(value)
                }
            ))
            .font(Theme.Font.role(PantopusTextStyle.small))
            .tracking(PantopusTextStyle.small.tracking)
            .foregroundStyle(Theme.Color.appText)
            .submitLabel(SubmitLabel.search)
            .onSubmit { config.onSubmit?() }
            .focused(focus)
            // The placeholder disappears once a query is typed; keep it as the
            // field's name for VoiceOver (as the search screens do).
            .accessibilityLabel(config.placeholder)
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, Spacing.s2)
        .typesInFieldOnTap(focus)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appSurface)
        .accessibilityIdentifier("listOfRowsSearchBar")
    }
}

// MARK: - Chip strip

private struct ChipStripRow: View {
    let config: ChipStripConfig
    @Environment(\.mainButtonKind) private var mainButtonKind

    /// The lit chip: violet on a business's own tabs.
    private var lit: Color {
        mainButtonKind == .business ? Theme.Color.businessSolid : Theme.Color.primary600
    }

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.s2) {
                ForEach(config.chips) { chip in
                    Button { config.onSelect(chip.id) } label: {
                        HStack(spacing: Spacing.s1) {
                            if let icon = chip.icon {
                                Icon(icon, size: 12, color: foreground(for: chip.id))
                            }
                            Text(chip.label)
                                .pantopusTextStyle(.caption)
                                .foregroundStyle(foreground(for: chip.id))
                        }
                        .padding(.horizontal, Spacing.s3)
                        .frame(height: 30)
                        .background(background(for: chip.id))
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                                .stroke(borderColor(for: chip.id), lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
                        .pointerLift(cornerRadius: Radii.pill)
                        // 44 pt to tap, inside the strip's own padding; the
                        // chip draws as before.
                        .hitArea(vertical: 7)
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("chip.\(chip.id)")
                    .accessibilityAddTraits(
                        config.selectedId == chip.id ? [.isButton, .isSelected] : .isButton
                    )
                }
            }
            .padding(.horizontal, Spacing.s4)
        }
        // Half folded like a book, the chips keep to the larger side of the fold and scroll there, as the tabs do.
        .besideFold()
        .padding(.vertical, Spacing.s2)
        .stopsBeforeOcclusion()
        .background(Theme.Color.appSurface)
    }

    private func isOn(_ id: String) -> Bool {
        config.selectedId == id
    }

    private func background(for id: String) -> Color {
        isOn(id) ? lit : Theme.Color.appSurface
    }

    private func foreground(for id: String) -> Color {
        isOn(id) ? Theme.Color.appTextInverse : Theme.Color.appTextStrong
    }

    private func borderColor(for id: String) -> Color {
        isOn(id) ? lit : Theme.Color.appBorder
    }
}

// MARK: - Clear of the closed Duo's strip

extension View {
    /// For a row that scrolls sideways: it runs into the room after it as before, up to where something covers the
    /// screen across it. Closed, the iPhone Duo's strip beside the screen holds the clock and the Wi-Fi level with the
    /// tabs and chips, which ran on under them; Apple reports what covers the screen as an occlusion region. Open
    /// sideways the strip starts past the end of the row, and upright it sits above the row.
    func stopsBeforeOcclusion() -> some View {
        modifier(StopsBeforeOcclusion())
    }
}

private struct StopsBeforeOcclusion: ViewModifier {
    /// Where an active occlusion region across the row begins after it, in the row's coordinates; nil for none.
    @State private var edge: CGFloat?

    func body(content: Content) -> some View {
        content
            .clipShape(BeforeOcclusion(edge: edge))
            .readsOcclusionEdge($edge)
    }
}

/// The row's drawing, cut only where an occlusion region begins after it.
private struct BeforeOcclusion: Shape {
    let edge: CGFloat?

    func path(in rect: CGRect) -> Path {
        // Far past any screen: with no region, nothing is cut.
        let far: CGFloat = 10000
        let maxX = edge ?? rect.maxX + far
        return Path(CGRect(x: rect.minX - far, y: rect.minY - far, width: maxX - rect.minX + far, height: rect.height + 2 * far))
    }
}

private extension View {
    /// Keeps `edge` at the nearest active occlusion region across this view's height after its trailing edge (iOS
    /// 27.1 reports them); nil before.
    @ViewBuilder
    func readsOcclusionEdge(_ edge: Binding<CGFloat?>) -> some View {
        #if compiler(>=6.4)
        if #available(iOS 27.1, *) {
            onGeometryChange(for: CGFloat?.self) { proxy in
                proxy.reservedRegions(kind: .occlusion)
                    .map(\.frame)
                    .filter { $0.minX >= proxy.size.width - 0.5 && $0.maxY > 0 && $0.minY < proxy.size.height }
                    .map(\.minX)
                    .min()
            } action: { edge.wrappedValue = $0 }
        } else {
            self
        }
        #else
        self
        #endif
    }
}

// MARK: - States

private struct LoadingRows: View {
    var body: some View {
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
            .readableWidth()
            .frame(maxWidth: .infinity)
            .besideFold()
        }
        .background(Theme.Color.appBg)
    }
}

private struct LoadedList: View {
    /// The system's default plain-list header insets (measured on iOS 26.5:
    /// 10 pt above and below the title, 16 pt either side), owned explicitly
    /// so the header can paint its own background edge to edge.
    static let headerInsets = EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16)

    /// A free-standing card's margins in an `.inset` section.
    private static let insetRow = EdgeInsets(top: Spacing.s1, leading: Spacing.s4, bottom: Spacing.s1, trailing: Spacing.s4)

    let sections: [RowSection]
    let hasMore: Bool
    let banner: BannerConfig?
    let listingContext: ListingContextConfig?
    let monoFooter: String?
    let loadMoreError: String?
    let onEndReached: () -> Void
    let onRetryLoadMore: () -> Void
    let onRefresh: () async -> Void
    var reservesFABSpace = false
    /// The search bar above has the keyboard: a tap on a row only closes it
    /// (founder request 2026-10-29); scrolling still scrolls.
    var isTyping = false
    /// The screen's own view for a flat section's row, nil for `RowView`.
    var rowOverride: (@MainActor (RowModel) -> AnyView?)?
    /// What a row's ··· opens on a big screen, pointing at it.
    var rowDialogs: (@MainActor (RowModel) -> AnyView)?
    /// Opens a tapped row beside the list (true) instead of what the row says, on a big screen.
    var besideTap: (@MainActor (RowModel) -> Bool)?
    /// The row open beside the list, tinted.
    var openedRowID: String?
    /// ↑ ↓ ↩ from an iPad's keyboard go through the rows (`ListOfRowsKeys`).
    var takesKeys = true

    var body: some View {
        if WideLayout.mayBeBigScreen {
            ScrollViewReader { proxy in
                list.modifier(ListOfRowsKeys(
                    rows: sections.flatMap(\.rows),
                    openedRowID: openedRowID,
                    isOn: takesKeys && !isTyping,
                    proxy: proxy
                ) { opening($0).onTap() })
            }
        } else {
            list
        }
    }

    private var list: some View {
        List {
            if let listingContext {
                Section {
                    ListingContextHeader(config: listingContext)
                        .listRowInsets(EdgeInsets(top: Spacing.s3, leading: Spacing.s4, bottom: 0, trailing: Spacing.s4))
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                }
            }
            if let banner {
                Section {
                    BannerCard(config: banner)
                        .listRowInsets(EdgeInsets(top: Spacing.s3, leading: Spacing.s4, bottom: 0, trailing: Spacing.s4))
                        .listRowSeparator(.hidden)
                        .listRowBackground(Color.clear)
                }
            }
            ForEach(sections) { section in
                Section {
                    sectionBody(section)
                } header: {
                    sectionHeader(section)
                }
            }
            if let loadMoreError {
                // Same treatment as Pulse's failed page: the loaded rows stay
                // and Try again re-requests the page that failed.
                VStack(spacing: Spacing.s2) {
                    Text(loadMoreError)
                        .font(.system(size: 13.5))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .multilineTextAlignment(.center)
                    Button("Try again", action: onRetryLoadMore)
                        .font(.system(size: 14, weight: .semibold))
                        .frame(minHeight: 44)
                        .pointerHighlightsWords()
                        .accessibilityIdentifier("listOfRowsLoadMoreRetry")
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, Spacing.s3)
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
                .accessibilityElement(children: .contain)
                .accessibilityIdentifier("listOfRowsLoadMoreError")
            } else if hasMore {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .onAppear(perform: onEndReached)
            }
            if let monoFooter {
                // Same mono-footer treatment as `GroupedListView` /
                // `PaymentsView` so A14 settings screens read identically.
                Text(monoFooter)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(Theme.Color.appTextMuted)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, Spacing.s4)
                    .padding(.top, 18)
                    .padding(.bottom, Spacing.s1)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .accessibilityIdentifier("listOfRowsMonoFooter")
            }
            // With a FAB, the end of the list scrolls clear of it instead of sitting under it. Room inside the
            // list, not a view inset below it: the tab bar took a view there for the screen's own bottom bar and
            // stayed put while the list scrolled (founder request 2026-11-07).
            if reservesFABSpace {
                Color.clear
                    .frame(height: Spacing.s16 + Spacing.s5)
                    .listRowInsets(EdgeInsets())
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .accessibilityHidden(true)
            }
        }
        .listStyle(.plain)
        .refreshable { await onRefresh() }
        .scrollDismissesKeyboard(.immediately)
        .scrollContentBackground(.hidden)
        .background(Theme.Color.appBg)
    }

    @ViewBuilder private func sectionBody(_ section: RowSection) -> some View {
        switch section.style {
        case .flat, .inset:
            ForEach(section.rows) { row in
                let drawn = opening(row)
                let custom = rowOverride?(drawn)
                flatRow(drawn, custom: custom)
                    .listOfRowsKeyHighlight(row.id)
                    .closesKeyboardFirst(isTyping)
                    .listRowInsets(section.style == .inset ? Self.insetRow : EdgeInsets())
                    .listRowSeparator(.hidden)
                    // The open row's own card is tinted (`RowView`); a screen's own view for a row gets the tint around it.
                    .listRowBackground(custom != nil && row.id == openedRowID ? Theme.Color.primary100 : Color.clear)
                    .rowDestructiveSwipe(row.destructiveAction)
            }
            if let footer = section.footer {
                sectionFooter(section.id, text: footer)
                    .listRowInsets(EdgeInsets(top: Spacing.s2, leading: Spacing.s4, bottom: 0, trailing: Spacing.s4))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
        case .card:
            VStack(alignment: .leading, spacing: Spacing.s2) {
                VStack(spacing: Spacing.s0) {
                    ForEach(Array(section.rows.enumerated()), id: \.element.id) { index, row in
                        RowView(
                            row: opening(row),
                            cardContext: .grouped(isLast: index == section.rows.count - 1),
                            isOpen: row.id == openedRowID,
                            dialogs: rowDialogs
                        )
                        .listOfRowsKeyHighlight(row.id, cornerRadius: 0)
                        .closesKeyboardFirst(isTyping)
                        if index < section.rows.count - 1 {
                            Divider().background(Theme.Color.appBorder)
                        }
                    }
                }
                .background(Theme.Color.appSurface)
                .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                        .stroke(Theme.Color.appBorder, lineWidth: 1)
                )
                if let footer = section.footer {
                    sectionFooter(section.id, text: footer)
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s2)
            .listRowInsets(EdgeInsets())
            .listRowSeparator(.hidden)
            .listRowBackground(Color.clear)
        }
    }

    /// The row as drawn: on a big screen a tap opens it beside the list where the screen has a view for it.
    private func opening(_ row: RowModel) -> RowModel {
        guard let besideTap else { return row }
        var drawn = row
        let tap = row.onTap
        drawn.onTap = {
            MainActor.assumeIsolated {
                if !besideTap(row) { tap() }
            }
        }
        return drawn
    }

    @ViewBuilder private func flatRow(_ row: RowModel, custom: AnyView?) -> some View {
        if let custom {
            custom
        } else {
            RowView(row: row, isOpen: row.id == openedRowID, dialogs: rowDialogs)
        }
    }

    private func sectionFooter(_ sectionId: String, text: String) -> some View {
        Text(text)
            .font(.system(size: 11.5))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("listOfRowsSectionFooter_\(sectionId)")
    }

    @ViewBuilder private func sectionHeader(_ section: RowSection) -> some View {
        if let header = section.header {
            sectionHeaderContent(section, header: header)
                // Plain-list headers stay pinned while rows scroll under them,
                // so the header owns its insets and paints the list's own
                // background behind itself; rows no longer show through the
                // title. Same colour as the list, so nothing changes at rest.
                .padding(Self.headerInsets)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Theme.Color.appBg)
                .listRowInsets(EdgeInsets())
        }
    }

    private func sectionHeaderContent(_ section: RowSection, header: String) -> some View {
        HStack(spacing: Spacing.s2) {
            SectionHeader(header)
                .textCase(nil)
            if let count = section.count {
                Text("(\(count))")
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
            Spacer()
            if let onSeeAll = section.onSeeAll {
                Button(action: onSeeAll) {
                    HStack(spacing: Spacing.s1) {
                        Text("See all")
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.primaryInk)
                        Icon(.chevronRight, size: 12, color: Theme.Color.primaryInk)
                    }
                    .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("See all \(header)")
            }
        }
    }
}

private struct BannerCard: View {
    let config: BannerConfig

    var body: some View {
        let content = HStack(spacing: Spacing.s3) {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                    .fill(Theme.Color.appSurface)
                    .overlay(
                        RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                            .stroke(tokens.border, lineWidth: 1)
                    )
                Icon(config.icon, size: 16, color: tokens.foreground)
            }
            .frame(width: 32, height: 32)
            VStack(alignment: .leading, spacing: 2) {
                Text(config.title)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appText)
                if let subtitle = config.subtitle {
                    Text(subtitle)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
            Spacer()
            if let cta = config.cta {
                BannerCTAButton(cta: cta)
            }
        }
        .padding(Spacing.s3)
        .background(tokens.background)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(tokens.border, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))

        // When a CTA is present, the focused action is the pill — don't
        // wrap the whole card in a Button (would steal the CTA's tap).
        if config.cta == nil, let onTap = config.onTap {
            Button(action: onTap) { content.pointerCardHover(cornerRadius: Radii.md) }
                .buttonStyle(.plain)
        } else {
            content
        }
    }

    private var tokens: BannerTokens {
        BannerTokens(tint: config.tint)
    }
}

/// Resolved token pair (background / border / foreground) for a banner
/// tint. Centralised so the BannerCard and any future banner consumers
/// don't fork the lookup.
private struct BannerTokens {
    let background: Color
    let border: Color
    let foreground: Color

    init(tint: BannerCTATint) {
        switch tint {
        case .primary:
            background = Theme.Color.primary50
            border = Theme.Color.primary100
            foreground = Theme.Color.primary600
        case .home:
            background = Theme.Color.homeBg
            border = Theme.Color.homeBg
            foreground = Theme.Color.home
        case .business:
            background = Theme.Color.businessBg
            border = Theme.Color.businessBg
            foreground = Theme.Color.business
        case .warning:
            background = Theme.Color.warningBg
            border = Theme.Color.warningBg
            foreground = Theme.Color.warning
        }
    }
}

private struct BannerCTAButton: View {
    let cta: BannerCTA

    var body: some View {
        Button(action: cta.handler) {
            HStack(spacing: Spacing.s1) {
                if let icon = cta.icon {
                    Icon(icon, size: 14, color: Theme.Color.appTextInverse)
                }
                Text(cta.label)
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .padding(.horizontal, Spacing.s3)
            .padding(.vertical, 7)
            .background(tintColor)
            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
            .pointerLift(cornerRadius: Radii.sm)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(cta.accessibilityLabel)
        .background { cta.dialogs?() }
    }

    private var tintColor: Color {
        switch cta.tint {
        case .primary: Theme.Color.primary600
        case .home: Theme.Color.home
        case .business: Theme.Color.business
        case .warning: Theme.Color.warning
        }
    }
}

private struct ListingContextHeader: View {
    let config: ListingContextConfig

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            card
            if config.offerCount != nil || config.sortLabel != nil {
                sortStrip
                    .padding(.top, Spacing.s3)
            }
        }
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            HStack(alignment: .center, spacing: Spacing.s3) {
                thumbnail
                VStack(alignment: .leading, spacing: Spacing.s1) {
                    HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                        Text(config.title)
                            .pantopusTextStyle(.body)
                            .fontWeight(.semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .lineLimit(1)
                        Spacer(minLength: Spacing.s1)
                        Text(config.askPrice)
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(Theme.Color.appText)
                        if let onEditPrice = config.onEditPrice {
                            Button {
                                onEditPrice()
                            } label: {
                                Icon(
                                    .pencil,
                                    size: 14,
                                    strokeWidth: 2.0,
                                    color: Theme.Color.primaryInk
                                )
                                .frame(width: 28, height: 28)
                                .background(Theme.Color.primary50)
                                .clipShape(Circle())
                                .pointerLift(cornerRadius: Radii.pill)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Edit price")
                            .accessibilityIdentifier("listingContextEditPrice")
                        }
                    }
                    if !config.meta.isEmpty {
                        metaRow
                    }
                    StatusChip(
                        config.statusChip.label,
                        variant: config.statusChip.variant,
                        icon: config.statusChip.icon
                    )
                    .padding(.top, 2)
                }
            }
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .accessibilityIdentifier("listingContextHeader")
    }

    private var thumbnail: some View {
        ZStack {
            switch config.thumbnail {
            case let .icon(icon, gradient):
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [gradient.start, gradient.end],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                Icon(icon, size: 28, color: Theme.Color.appTextInverse)
            case let .url(url, fallback, gradient):
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [gradient.start, gradient.end],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                CachedAsyncImage(url: url) { phase in
                    switch phase {
                    case let .success(image):
                        image.resizable().aspectRatio(contentMode: .fill)
                    default:
                        Icon(fallback, size: 28, color: Theme.Color.appTextInverse)
                    }
                }
            }
        }
        .frame(width: 64, height: 64)
        // At the square, not at the photo's own shape: a wide one would lie over the words beside it.
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }

    private var metaRow: some View {
        HStack(spacing: Spacing.s2) {
            ForEach(Array(config.meta.enumerated()), id: \.offset) { index, item in
                if index > 0 {
                    Text("·")
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
                HStack(spacing: 3) {
                    if let icon = item.icon {
                        Icon(icon, size: 11, color: Theme.Color.appTextSecondary)
                    }
                    Text(item.text)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextSecondary)
                }
            }
        }
    }

    private var sortStrip: some View {
        HStack(alignment: .center) {
            if let count = config.offerCount {
                Text("\(count) \(count == 1 ? "offer" : "offers")")
                    .pantopusTextStyle(.caption)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appTextStrong)
                    .accessibilityIdentifier("listingContextOfferCount")
            }
            Spacer()
            if let sortLabel = config.sortLabel {
                if !config.sortOptions.isEmpty {
                    sortMenu(label: sortLabel)
                } else if let onSort = config.onSort {
                    Button(action: onSort) {
                        sortLabelView(sortLabel).pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("listingContextSort")
                } else {
                    sortLabelView(sortLabel)
                }
            }
        }
    }

    private func sortMenu(label: String) -> some View {
        Menu {
            ForEach(config.sortOptions) { option in
                Button {
                    option.select()
                } label: {
                    if option.isSelected {
                        Label(option.label, systemImage: "checkmark")
                    } else {
                        Text(option.label)
                    }
                }
                .accessibilityIdentifier("listingContextSortOption-\(option.id)")
            }
        } label: {
            sortLabelView(label).pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("listingContextSort")
    }

    private func sortLabelView(_ label: String) -> some View {
        HStack(spacing: Spacing.s1) {
            Icon(.arrowsRepeat, size: 12, color: Theme.Color.appTextSecondary)
            Text(label)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
            Icon(.chevronDown, size: 12, color: Theme.Color.appTextSecondary)
        }
    }
}

private struct ListOfRowsErrorBanner: View {
    let message: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: Spacing.s4) {
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load the list")
                .pantopusTextStyle(.h3)
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .pantopusTextStyle(.small)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            PrimaryButton(title: "Try again") { await MainActor.run { retry() } }
                .frame(maxWidth: 240)
        }
        .padding(Spacing.s6)
        .readableWidth()
        .centeredClearOfFold()
        .background(Theme.Color.appBg)
    }
}

// MARK: - Row

/// Whether a row is rendered inside a grouped section card (Discover hub
/// style) or as a free-standing card.
enum RowCardContext {
    case standalone
    case grouped(isLast: Bool)

    var paintsOwnBackground: Bool {
        switch self {
        case .standalone: true
        case .grouped: false
        }
    }
}

/// Public free-standing renderer for a single `RowModel`, so surfaces
/// that compose their own list container — notably the `SearchListShell`
/// row builders — reuse the exact list-row visual (leading tile, content
/// column, trailing slot, highlight chrome) without re-implementing it.
/// Renders the standalone-card variant; group the rows yourself when you
/// need the Discover-hub card-stack look.
public struct ListRowCard: View {
    private let row: RowModel
    /// Set in a search that opens a result beside its results: this row's result does too (`SearchListShell.opensBeside`).
    @Environment(\.searchResultOpener) private var searchResultOpener

    public init(row: RowModel) {
        self.row = row
    }

    public var body: some View {
        RowView(row: opening, isOpen: searchResultOpener?.isOpen == true)
            .searchResultKeyTint()
    }

    private var opening: RowModel {
        guard let open = searchResultOpener?.openOwn else { return row }
        var drawn = row
        let tap = row.onTap
        drawn.onTap = {
            MainActor.assumeIsolated {
                if !open() { tap() }
            }
        }
        return drawn
    }
}

/// Single row card. `internal` (not `private`) so reuse surfaces like the
/// Document Search results list can render an identical row outside the
/// `ListOfRowsView` `List` body. Mirrors Android's `internal fun RowView`.
struct RowView: View {
    let row: RowModel
    var cardContext: RowCardContext = .standalone
    /// The row's item is open beside the list: tinted like the open chat's row, and read as selected.
    var isOpen = false
    /// What its buttons open, pointing at them (`ListOfRowsView.rowDialogs(_:)`).
    var dialogs: (@MainActor (RowModel) -> AnyView)?

    /// Which part of the row its dialogs point at.
    private enum DialogSpot {
        case row
        case trailing
        case footer
    }

    /// The row's ···; the row itself where a swipe or a long press asks; else the buttons under or beside its words.
    private var dialogSpot: DialogSpot {
        if case .kebab = row.trailing, row.onSecondary != nil { return .trailing }
        if row.destructiveAction != nil { return .row }
        if row.footer?.actions.isEmpty == false { return .footer }
        return trailingHasOwnActions ? .trailing : .row
    }

    private func dialogs(at spot: DialogSpot) -> AnyView? {
        spot == dialogSpot ? dialogs?(row) : nil
    }

    var body: some View {
        tappableCard.background { dialogs(at: .row) }
    }

    @ViewBuilder private var tappableCard: some View {
        let card = cardBody
            .padding(cardContext.paintsOwnBackground ? Spacing.s3 : Spacing.s3)
            .background(rowBackground)
            .overlay(rowOverlay)
            .clipShape(RoundedRectangle(cornerRadius: cardCornerRadius, style: .continuous))
            .contentShape(Rectangle())
            .opacity(row.highlight == .archived || row.highlight == .muted ? 0.78 : 1.0)
            .pointerRowHover(cornerRadius: cardCornerRadius)

        if row.footer == nil && row.bodyText == nil && !trailingHasOwnActions {
            // Whole-row tap is the canonical interaction when no inline
            // footer (or link in the body) competes for taps.
            Button(action: row.onTap) { card }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityLabel(a11yLabel)
                .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
                .rowDestructiveMenu(row.destructiveAction)
        } else if row.footer == nil {
            // Inline trailing buttons (a request's Invite / Decline, a copy
            // button, a kebab) stay their own VoiceOver elements; the rest of
            // the row is one button element (`rowContent`). Combining the
            // whole card would leave those buttons unreachable.
            card
                .onTapGesture(perform: row.onTap)
                .accessibilityElement(children: .contain)
                .rowDestructiveMenu(row.destructiveAction)
        } else {
            // With a footer, tap-the-card still routes to row.onTap, but
            // the inner buttons capture their own taps.
            card
                .onTapGesture(perform: row.onTap)
                .accessibilityElement(children: .contain)
                .rowDestructiveMenu(row.destructiveAction)
        }
    }

    // MARK: Card geometry

    private var cardCornerRadius: CGFloat {
        switch cardContext {
        case .standalone: Radii.lg
        case .grouped: 0
        }
    }

    @ViewBuilder private var rowBackground: some View {
        switch (cardContext, row.highlight) {
        case _ where isOpen:
            Theme.Color.primary100
        case (.grouped, _):
            Color.clear
        case (.standalone, .unread):
            Theme.Color.primary25
        case (.standalone, _):
            Theme.Color.appSurface
        }
    }

    @ViewBuilder private var rowOverlay: some View {
        switch (cardContext, row.highlight) {
        case (.grouped, _):
            EmptyView()
        case (.standalone, .unread):
            RoundedRectangle(cornerRadius: cardCornerRadius, style: .continuous)
                .stroke(Theme.Color.personalBg, lineWidth: 1)
        case (.standalone, .leading):
            RoundedRectangle(cornerRadius: cardCornerRadius, style: .continuous)
                .stroke(Theme.Color.warning, lineWidth: 1)
        case (.standalone, _):
            RoundedRectangle(cornerRadius: cardCornerRadius, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        }
    }

    private var cardBody: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            if row.highlight == .leading {
                LeadingBadge()
            }
            HStack(alignment: .top, spacing: Spacing.s3) {
                rowContent
                Spacer(minLength: Spacing.s2)
                TrailingView(
                    trailing: row.trailing,
                    onSecondary: row.secondaryOpensRow ? row.onTap : row.onSecondary,
                    rowTitle: row.accessibleName
                )
                .background { dialogs(at: .trailing) }
            }
            .frame(minHeight: row.title.isEmpty && row.body != nil ? 0 : 60)
            if let note = row.note {
                NoteBlock(text: note)
            }
            RefundNote(row.refundNote, size: 13)
            if let engagement = row.engagement {
                EngagementStrip(engagement: engagement)
            }
            if let footer = row.footer {
                FooterStack(footer: footer, onOpenRow: row.onTap)
                    .background { dialogs(at: .footer) }
            }
        }
    }

    /// Trailing controls with their own tap handlers.
    private var trailingHasOwnActions: Bool {
        switch row.trailing {
        case .circularAction, .verticalActions, .iconActions, .pillButton: true
        case .kebab: row.onSecondary != nil
        default: false
        }
    }

    /// Leading + text. With inline trailing buttons (and no footer) they form
    /// one VoiceOver button that runs the row's tap; otherwise `Group` keeps
    /// them flat in the card's `HStack`, exactly as before.
    @ViewBuilder private var rowContent: some View {
        if row.footer == nil && trailingHasOwnActions {
            HStack(alignment: .top, spacing: Spacing.s3) {
                LeadingView(leading: row.leading)
                    .momentsRing(of: row.momentsUserId, spoken: false)
                contentColumn
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(a11yLabel)
            .accessibilityAddTraits(isOpen ? [.isButton, .isSelected] : .isButton)
            .accessibilityAction { row.onTap() }
        } else {
            Group {
                LeadingView(leading: row.leading)
                    .momentsRing(of: row.momentsUserId, spoken: false)
                contentColumn
            }
        }
    }

    private var contentColumn: some View {
        VStack(alignment: .leading, spacing: 2) {
            if let headerChips = row.headerChips, !headerChips.isEmpty {
                ChipRowView(
                    bidderStack: nil,
                    chips: headerChips,
                    timeMeta: row.timeMeta,
                    metaTail: nil,
                    splitWith: nil
                )
                .padding(.bottom, 2)
            }
            if let overline = row.archetypeOverline, !overline.isEmpty {
                archetypeOverlineView(overline)
            }
            if !row.title.isEmpty {
                titleLine
            }
            if let subtitle = row.subtitle {
                metaLine(text: subtitle, icon: row.subtitleIcon)
            }
            if let text = row.bodyText {
                Text(text)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 2)
            } else if let body = row.body {
                bodyLine(text: body, icon: row.bodyIcon, emphasis: row.bodyEmphasis, lines: row.bodyIsWhole ? nil : 2)
            }
            if (row.chips?.isEmpty == false) || row.bidderStack != nil || row.splitWith != nil {
                ChipRowView(
                    bidderStack: row.bidderStack,
                    chips: row.chips ?? [],
                    timeMeta: row.headerChips == nil ? row.timeMeta : nil,
                    metaTail: row.metaTail,
                    splitWith: row.splitWith,
                    wraps: row.wrapChips
                )
                .padding(.top, Spacing.s1)
            }
        }
    }

    private func metaLine(
        text: String,
        icon: PantopusIcon?,
        topPadding: CGFloat = 0,
        lines: Int? = 2
    ) -> some View {
        HStack(alignment: .center, spacing: Spacing.s1) {
            if let icon {
                Icon(icon, size: 11, color: Theme.Color.appTextSecondary)
            }
            Text(text)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .lineLimit(lines)
                .fixedSize(horizontal: false, vertical: lines == nil)
        }
        .padding(.top, topPadding)
    }

    @ViewBuilder
    private func bodyLine(
        text: String,
        icon: PantopusIcon?,
        emphasis: RowBodyEmphasis,
        lines: Int?
    ) -> some View {
        switch emphasis {
        case .secondary:
            metaLine(text: text, icon: icon, topPadding: 2, lines: lines)
        case .primary:
            HStack(alignment: .top, spacing: Spacing.s1) {
                if let icon {
                    Icon(icon, size: 13, color: Theme.Color.appText)
                        .padding(.top, 2)
                }
                Text(text)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(lines)
                    .fixedSize(horizontal: false, vertical: lines == nil)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.top, 2)
        }
    }

    /// T6.0b — small uppercase magic-violet overline rendered above the
    /// title. Truncates with ellipsis at 24 characters so a long
    /// archetype string can't push the title off-screen.
    @ViewBuilder
    private func archetypeOverlineView(_ overline: String) -> some View {
        let truncated = overline.count > 24
            ? String(overline.prefix(24)) + "…"
            : overline
        Text(truncated.uppercased())
            .font(.system(size: 10, weight: .semibold))
            .tracking(0.6)
            .foregroundStyle(Theme.Color.magic)
            .lineLimit(1)
            .padding(.bottom, 2)
            .accessibilityIdentifier("rowArchetypeOverline")
    }

    private var titleLine: some View {
        HStack(alignment: .center, spacing: Spacing.s1) {
            Text(row.title)
                .pantopusTextStyle(.body)
                .foregroundStyle(row.titleIsExample ? Theme.Color.appTextMuted : Theme.Color.appText)
                .fontWeight(row.highlight == .unread ? .bold : .semibold)
                .lineLimit(row.titleLineLimit)
                .fixedSize(horizontal: false, vertical: row.titleLineLimit == nil)
            if let chip = row.inlineChip {
                ChipPill(chip: chip)
            }
            if row.highlight == .unread {
                Spacer(minLength: Spacing.s0)
                Circle()
                    .fill(Theme.Color.primary600)
                    .frame(width: 8, height: 8)
            }
        }
    }

    private var a11yLabel: String {
        var parts = [row.title]
        if let subtitle = row.subtitle { parts.append(subtitle) }
        if let body = row.body { parts.append(body) }
        if let refundNote = row.refundNote { parts.append(refundNote) }
        if case let .statusChip(text, _) = row.trailing { parts.append(text) }
        // Bills, maintenance and received invoices: the amount and its status (Android's merged row reads both).
        if case let .amountWithChip(amount, chipText, _, _) = row.trailing { parts.append(contentsOf: [amount, chipText]) }
        if case let .pillButton(label, _, _) = row.trailing { parts.append(label) }
        if let chips = row.chips {
            parts.append(contentsOf: chips.map(\.text))
        }
        if let time = row.timeMeta { parts.append(time) }
        if row.highlight == .unread { parts.append("unread") }
        // Rows without a title (My posts) would otherwise start with an empty segment.
        return parts.filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

// MARK: - Destructive row affordances

/// Long-press context menu + trailing swipe action for a row that
/// carries a `RowDestructiveAction`. Rows without one are returned
/// untouched, so no existing screen changes gesture behaviour.
private extension View {
    @ViewBuilder
    func rowDestructiveMenu(_ action: RowDestructiveAction?) -> some View {
        if let action {
            contextMenu {
                Button(role: .destructive, action: action.handler) {
                    Label(action.label, systemImage: "trash")
                }
                .accessibilityIdentifier(action.identifier ?? "rowDestructiveAction")
            }
        } else {
            self
        }
    }

    @ViewBuilder
    func rowDestructiveSwipe(_ action: RowDestructiveAction?) -> some View {
        if let action {
            swipeActions(edge: .trailing, allowsFullSwipe: false) {
                AskingSwipeButton(title: action.label, action: action.handler)
                    .accessibilityIdentifier(action.identifier ?? "rowDestructiveAction")
            }
        } else {
            self
        }
    }
}

// MARK: - Leading view

private struct LeadingView: View {
    let leading: RowLeading

    var body: some View {
        switch leading {
        case let .icon(icon, tint):
            Icon(icon, size: 20, color: tint)
                .frame(width: 40, height: 40)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        case let .avatar(name, imageURL, identity, ringProgress):
            AvatarWithIdentityRing(
                name: name,
                imageURL: imageURL,
                identity: identity,
                ringProgress: ringProgress
            )
        case .none:
            EmptyView()
        case let .typeIcon(icon, background, foreground):
            Icon(icon, size: 19, color: foreground)
                .frame(width: 40, height: 40)
                .background(background)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        case let .categoryGradientIcon(icon, gradient):
            Icon(icon, size: 20, color: Theme.Color.appTextInverse)
                .frame(width: 40, height: 40)
                .background(
                    LinearGradient(
                        colors: [gradient.start, gradient.end],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        case let .avatarWithBadge(name, imageURL, background, size, verified):
            avatarWithBadge(
                name: name,
                imageURL: imageURL,
                background: background,
                size: size,
                verified: verified
            )
        case let .thumbnail(image, size):
            thumbnail(image: image, size: size)
        case let .bidderStack(bidders, overflow):
            BidderStack(bidders: bidders, overflow: overflow)
        case let .magicArchetypeTile(icon, gradient):
            magicArchetypeTile(icon: icon, gradient: gradient)
        }
    }

    /// 44pt rounded gradient tile + sparkles disc clipped over the top-
    /// right corner. Matches the `ArchetypeTile` block in
    /// `mytasks-frames.jsx`.
    private func magicArchetypeTile(icon: PantopusIcon, gradient: GradientPair) -> some View {
        Icon(icon, size: 22, strokeWidth: 1.7, color: Theme.Color.appTextInverse)
            .frame(width: 44, height: 44)
            .background(
                LinearGradient(
                    colors: [gradient.start, gradient.end],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            )
            .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))
            .overlay(alignment: .topTrailing) {
                Icon(.sparkles, size: 10, strokeWidth: 2.4, color: Theme.Color.magic)
                    .frame(width: 18, height: 18)
                    .background(Theme.Color.appSurface)
                    .clipShape(Circle())
                    .overlay(
                        Circle().strokeBorder(Theme.Color.magicBorder, lineWidth: 1.5)
                    )
                    .offset(x: 3, y: -3)
                    .pantopusShadow(.sm)
            }
    }

    private func avatarWithBadge(
        name: String,
        imageURL: URL?,
        background: AvatarBackground,
        size: AvatarBadgeSize,
        verified: Bool
    ) -> some View {
        let initials = name.split(separator: " ").prefix(2).map { $0.prefix(1) }.joined().uppercased()
        return ZStack(alignment: .bottomTrailing) {
            ZStack {
                switch background {
                case let .solid(color):
                    Circle().fill(color)
                case let .gradient(pair):
                    Circle().fill(
                        LinearGradient(
                            colors: [pair.start, pair.end],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                }
                if let url = imageURL {
                    CachedAsyncImage(url: url) { image in
                        image.resizable().aspectRatio(contentMode: .fill)
                    } placeholder: {
                        Text(initials)
                            .font(.system(size: size.size * 0.32, weight: .bold))
                            .foregroundStyle(Theme.Color.appTextInverse)
                    }
                    .clipShape(Circle())
                } else {
                    Text(initials)
                        .font(.system(size: size.size * 0.32, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
            }
            .frame(width: size.size, height: size.size)
            if verified {
                VerifiedBadge(size: 16)
                    .offset(x: 2, y: 2)
            }
        }
    }

    private func thumbnail(image: ThumbnailImage, size: ThumbnailSize) -> some View {
        ZStack {
            switch image {
            case let .icon(icon, gradient):
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [gradient.start, gradient.end],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                Icon(icon, size: size.size * 0.42, color: Theme.Color.appTextInverse)
            case let .url(url, fallback, gradient):
                RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                    .fill(
                        LinearGradient(
                            colors: [gradient.start, gradient.end],
                            startPoint: .topLeading,
                            endPoint: .bottomTrailing
                        )
                    )
                CachedAsyncImage(url: url) { phase in
                    switch phase {
                    case let .success(image):
                        image.resizable().aspectRatio(contentMode: .fill)
                    default:
                        Icon(fallback, size: size.size * 0.42, color: Theme.Color.appTextInverse)
                    }
                }
            }
        }
        .frame(width: size.size, height: size.size)
        // At the square, not at the photo's own shape: a wide one would lie over the words beside it.
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }
}

// MARK: - Trailing view

private struct TrailingView: View {
    let trailing: RowTrailing
    let onSecondary: (@Sendable () -> Void)?
    let rowTitle: String

    var body: some View {
        switch trailing {
        case let .statusChip(text, variant):
            StatusChip(text, variant: variant)
        case .chevron:
            Icon(.chevronRight, size: 18, color: Theme.Color.appTextSecondary)
        case .kebab:
            if let handler = onSecondary {
                Button(action: handler) {
                    Icon(.moreHorizontal, size: 20, color: Theme.Color.appTextSecondary)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel(rowTitle.isEmpty ? "More actions" : "More actions for \(rowTitle)")
            }
        case .none:
            EmptyView()
        case let .amountWithChip(amount, chipText, chipVariant, chipIcon):
            VStack(alignment: .trailing, spacing: Spacing.s1) {
                Text(amount)
                    .pantopusTextStyle(.body)
                    .fontWeight(.bold)
                    .foregroundStyle(Theme.Color.appText)
                StatusChip(chipText, variant: chipVariant, icon: chipIcon)
            }
        case let .circularAction(icon, accessibilityLabel, background, foreground, handler):
            Button(action: handler) {
                ZStack {
                    Circle().fill(background)
                    Icon(icon, size: 17, color: foreground)
                }
                .frame(width: 38, height: 38)
                .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(accessibilityLabel)
        case let .verticalActions(primary, secondary):
            VStack(spacing: Spacing.s1) {
                CompactButton(
                    title: primary.label,
                    variant: primary.variant,
                    size: .inlineAction,
                    action: primary.handler
                ).accessibilityIdentifier(primary.identifier ?? "rowVerticalAction_" + primary.label)
                CompactButton(
                    title: secondary.label,
                    variant: secondary.variant,
                    size: .inlineAction,
                    action: secondary.handler
                ).accessibilityIdentifier(secondary.identifier ?? "rowVerticalAction_" + secondary.label)
            }
            .frame(width: 90)
        case let .priceStack(amount, sublabel):
            VStack(alignment: .trailing, spacing: 2) {
                Text(amount)
                    .pantopusTextStyle(.body)
                    .fontWeight(.bold)
                    .foregroundStyle(Theme.Color.appText)
                if let sublabel {
                    Text(sublabel)
                        .pantopusTextStyle(.caption)
                        .foregroundStyle(Theme.Color.appTextMuted)
                }
            }
        case let .iconActions(primary, secondary):
            HStack(spacing: Spacing.s1) {
                IconActionButton(action: primary)
                IconActionButton(action: secondary)
            }
        case let .pillButton(label, tone, handler):
            PillTrailingButton(label: label, tone: tone, rowTitle: rowTitle, handler: handler)
        }
    }
}

/// A14.4 — single inline labelled pill matching the design's `PillButton`
/// primitive: 6×14 padding · capsule radius · 1px border · 13pt semibold
/// label. Used by Blocked users' `Unblock` action in `.neutral` tone.
private struct PillTrailingButton: View {
    let label: String
    let tone: RowPillTone
    let rowTitle: String
    let handler: @Sendable () -> Void

    var body: some View {
        Button(action: handler) {
            Text(label)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(foreground)
                .padding(.horizontal, 14)
                .padding(.vertical, 6)
                .background(background)
                .overlay(Capsule().stroke(border, lineWidth: 1))
                .clipShape(Capsule())
                .pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(label) \(rowTitle)")
    }

    private var background: Color {
        switch tone {
        case .neutral, .danger: Theme.Color.appSurface
        case .primary: Theme.Color.primary600
        }
    }

    private var border: Color {
        switch tone {
        case .neutral: Theme.Color.appBorderStrong
        case .primary: Theme.Color.primary600
        case .danger: Theme.Color.errorBg
        }
    }

    private var foreground: Color {
        switch tone {
        case .neutral: Theme.Color.appTextStrong
        case .primary: Theme.Color.appTextInverse
        case .danger: Theme.Color.error
        }
    }
}

private struct IconActionButton: View {
    let action: RowIconAction

    var body: some View {
        Button(action: action.handler) {
            ZStack {
                RoundedRectangle(cornerRadius: Radii.sm, style: .continuous)
                    .fill(action.background)
                Icon(action.icon, size: 15, color: action.foreground)
            }
            .frame(width: 32, height: 32)
            .pointerLift(cornerRadius: Radii.sm)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(action.accessibilityLabel)
    }
}

// MARK: - Chip row

private struct ChipRowView: View {
    let bidderStack: BidderStackData?
    let chips: [RowChip]
    let timeMeta: String?
    let metaTail: String?
    /// T6.0a — right-edge split-payer stack (Bills). When set, renders
    /// "Split N ways" + 18pt overlapping avatars where `timeMeta` would
    /// otherwise sit. The two don't coexist on Bills rows in practice;
    /// when both are set, splitWith wins.
    let splitWith: SplitStackData?
    var wraps = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if wraps {
            FilterSheetFlowLayout(spacing: Spacing.s1) {
                chipContent
                trailingContent
            }
        } else {
            HStack(spacing: Spacing.s1) {
                // One line: chips keep their full labels, and chips wider than
                // the row scroll instead of squeezing (squeezed labels wrapped a
                // letter per line). The caption after them still truncates.
                if hasBidders || !chips.isEmpty {
                    ViewThatFits(in: .horizontal) {
                        chipStrip
                        ScrollView(.horizontal, showsIndicators: false) {
                            chipStrip
                        }
                        .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
                    }
                    .layoutPriority(1)
                }
                metaTailText
                Spacer(minLength: Spacing.s0)
                trailingContent
            }
        }
    }

    private var hasBidders: Bool {
        guard let bidderStack else { return false }
        return !bidderStack.bidders.isEmpty || bidderStack.overflow > 0
    }

    @ViewBuilder private var chipContent: some View {
        bidderAndChips
        metaTailText
    }

    private var chipStrip: some View {
        HStack(spacing: Spacing.s1) {
            bidderAndChips
        }
    }

    @ViewBuilder private var bidderAndChips: some View {
        if let bidderStack, hasBidders {
            BidderStack(bidders: bidderStack.bidders, overflow: bidderStack.overflow)
                .padding(.trailing, 2)
        }
        ForEach(Array(chips.enumerated()), id: \.offset) { _, chip in
            ChipPill(chip: chip)
        }
    }

    @ViewBuilder private var metaTailText: some View {
        if let metaTail {
            Text(metaTail)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextMuted)
                .lineLimit(1)
        }
    }

    @ViewBuilder private var trailingContent: some View {
        if let splitWith {
            SplitStackTail(data: splitWith)
        } else if let timeMeta {
            // Beside chips that scroll it keeps its line: squeezed, it wrapped a letter per line and left a tall gap.
            Text(timeMeta)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextMuted)
                .lineLimit(1)
                .layoutPriority(dynamicTypeSize.isAccessibilitySize ? 0 : 2)
        }
    }
}

/// Right-edge "Split N ways" caption + 18pt overlapping avatars,
/// rendered on Bills rows when the bill is split between household
/// members. Tone palette shared with `BidderStack` so a future feature
/// can mix the two without re-keying the colors.
private struct SplitStackTail: View {
    let data: SplitStackData

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Text(captionText)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextMuted)
                .lineLimit(1)
            avatars
        }
    }

    private var captionText: String {
        if data.totalWays > 1 {
            return "Split \(data.totalWays) ways"
        }
        return "Split"
    }

    private var avatars: some View {
        let visible = Array(data.members.prefix(3))
        return HStack(spacing: -4) {
            ForEach(Array(visible.enumerated()), id: \.element.id) { _, member in
                SplitAvatar(member: member)
            }
            if data.overflow > 0 {
                SplitOverflow(count: data.overflow)
            }
        }
    }
}

private struct SplitAvatar: View {
    let member: SplitMember

    var body: some View {
        Text(member.initials)
            .font(.system(size: 7, weight: .bold))
            .foregroundStyle(foreground)
            .frame(width: 18, height: 18)
            .background(Circle().fill(background))
            .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 1.5))
    }

    private var background: Color {
        switch member.tone {
        case .sky: Theme.Color.personalBg
        case .teal: Theme.Color.successBg
        case .amber: Theme.Color.warningBg
        case .rose: Theme.Color.errorBg
        case .violet: Theme.Color.businessBg
        case .slate: Theme.Color.appSurfaceSunken
        }
    }

    private var foreground: Color {
        switch member.tone {
        case .sky: Theme.Color.personal
        case .teal: Theme.Color.success
        case .amber: Theme.Color.warning
        case .rose: Theme.Color.error
        case .violet: Theme.Color.business
        case .slate: Theme.Color.appTextSecondary
        }
    }
}

private struct SplitOverflow: View {
    let count: Int

    var body: some View {
        Text("+\(count)")
            .font(.system(size: 7, weight: .bold))
            .foregroundStyle(Theme.Color.appTextSecondary)
            .frame(width: 18, height: 18)
            .background(Circle().fill(Theme.Color.appSurfaceSunken))
            .overlay(Circle().stroke(Theme.Color.appSurface, lineWidth: 1.5))
    }
}

private struct ChipPill: View {
    let chip: RowChip

    var body: some View {
        HStack(spacing: Spacing.s1) {
            if let icon = chip.icon {
                Icon(icon, size: 11, color: foreground)
            }
            Text(chip.text)
                .pantopusTextStyle(.caption)
                .foregroundStyle(foreground)
                .lineLimit(1)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 3)
        .background(background)
        .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
    }

    private var background: Color {
        switch chip.tint {
        case let .status(variant): backgroundFor(variant)
        case let .custom(background, _): background
        }
    }

    private var foreground: Color {
        switch chip.tint {
        case let .status(variant): foregroundFor(variant)
        case let .custom(_, foreground): foreground
        }
    }

    private func backgroundFor(_ variant: StatusChipVariant) -> Color {
        switch variant {
        case .success: Theme.Color.successBg
        case .warning: Theme.Color.warningBg
        case .error: Theme.Color.errorBg
        case .info: Theme.Color.infoBg
        case .personal: Theme.Color.personalBg
        case .home: Theme.Color.homeBg
        case .business: Theme.Color.businessBg
        case .neutral: Theme.Color.appSurfaceSunken
        }
    }

    private func foregroundFor(_ variant: StatusChipVariant) -> Color {
        switch variant {
        case .success: Theme.Color.success
        case .warning: Theme.Color.warning
        case .error: Theme.Color.error
        case .info: Theme.Color.info
        case .personal: Theme.Color.personal
        case .home: Theme.Color.home
        case .business: Theme.Color.business
        case .neutral: Theme.Color.appTextSecondary
        }
    }
}

// MARK: - Note + footer + leading badge

private struct NoteBlock: View {
    let text: String

    var body: some View {
        Text("\u{201C}\(text)\u{201D}")
            .pantopusTextStyle(.caption)
            .italic()
            .foregroundStyle(Theme.Color.appTextStrong)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, Spacing.s2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.Color.appSurfaceSunken)
            .overlay(
                Rectangle()
                    .fill(Theme.Color.appBorder)
                    .frame(width: 2),
                alignment: .leading
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.sm, style: .continuous))
            .padding(.leading, 52)
    }
}

private struct FooterStack: View {
    let footer: RowFooter
    /// The row's own tap, for a button that opens the same page (`RowFooterAction.opensRow`).
    let onOpenRow: @Sendable () -> Void

    var body: some View {
        VStack(spacing: Spacing.s0) {
            Divider().background(Theme.Color.appBorder)
                .padding(.bottom, Spacing.s2)
            if !footer.actions.isEmpty {
                HStack(spacing: Spacing.s1) {
                    ForEach(Array(footer.actions.enumerated()), id: \.offset) { _, action in
                        CompactButton(
                            title: action.title,
                            icon: action.icon,
                            variant: action.variant,
                            size: .footer
                        ) {
                            if action.opensRow { onOpenRow() } else { action.handler() }
                        }
                        .layoutPriority(Double(action.flex))
                        .accessibilityIdentifier(action.identifier ?? "rowFooterAction_\(action.title)")
                    }
                }
            }
            if let message = footer.message {
                Text(message)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.error)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, footer.actions.isEmpty ? 0 : Spacing.s2)
                    .accessibilityIdentifier(footer.messageIdentifier ?? "rowFooterMessage")
            }
        }
    }
}

/// Hairline-separated engagement footer — display-only icon+label items
/// on the left, optional CTA text-button on the right. Used by My posts
/// (`[8 replies] [142 views] ↳ Edit`).
private struct EngagementStrip: View {
    let engagement: RowEngagement

    var body: some View {
        VStack(spacing: Spacing.s0) {
            Divider().background(Theme.Color.appBorder)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s2)
            HStack(spacing: Spacing.s4) {
                ForEach(engagement.items) { item in
                    HStack(spacing: Spacing.s1) {
                        Icon(item.icon, size: 13, color: Theme.Color.appTextSecondary)
                        Text(item.label)
                            .pantopusTextStyle(.caption)
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                Spacer(minLength: Spacing.s1)
                if let cta = engagement.cta {
                    Button(action: cta.handler) {
                        HStack(spacing: Spacing.s1) {
                            if let icon = cta.icon {
                                Icon(icon, size: 12, color: Theme.Color.primaryInk)
                            }
                            Text(cta.label)
                                .pantopusTextStyle(.caption)
                                .fontWeight(.semibold)
                                .foregroundStyle(Theme.Color.primaryInk)
                        }
                        .pointerHighlightsWords()
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(cta.accessibilityLabel)
                    .accessibilityIdentifier(cta.accessibilityIdentifier ?? "rowEngagementCTA")
                }
            }
        }
    }
}

private struct LeadingBadge: View {
    var body: some View {
        HStack(spacing: 3) {
            Icon(.alertCircle, size: 9, color: Theme.Color.appTextInverse)
            Text("LEADING")
                .pantopusTextStyle(.caption)
                .fontWeight(.bold)
                .foregroundStyle(Theme.Color.appTextInverse)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 2)
        .background(Theme.Color.warningSolid)
        .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: - FAB

/// Also drawn by the Mailbox, which lays out its own screen.
struct FABButton: View {
    let action: FABAction

    var body: some View {
        Button(action: action.handler) {
            content.pointerLift(cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(action.accessibilityLabel)
        .accessibilityAddTraits(.isButton)
    }

    @ViewBuilder private var content: some View {
        switch action.variant {
        case .canonicalCreate:
            Icon(action.icon, size: 24, color: Theme.Color.appTextInverse)
                .frame(width: 56, height: 56)
                .background(tintBackground)
                .clipShape(Circle())
                .pantopusShadow(.primary)
        case .secondaryCreate:
            Icon(action.icon, size: 22, color: Theme.Color.appTextInverse)
                .frame(width: 52, height: 52)
                .background(tintBackground)
                .clipShape(Circle())
                .pantopusShadow(.primary)
        case let .extendedNav(label):
            HStack(spacing: Spacing.s2) {
                Icon(action.icon, size: 18, color: Theme.Color.appTextInverse)
                Text(label)
                    .pantopusTextStyle(.body)
                    .fontWeight(.semibold)
                    .foregroundStyle(Theme.Color.appTextInverse)
            }
            .padding(.horizontal, Spacing.s5)
            .frame(height: 48)
            .background(tintBackground)
            .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
            .pantopusShadow(.primary)
        case .magicCreate:
            // 60pt gradient FAB with sparkles disc clipped over the
            // top-right corner. Per the design's `PostFab` in
            // `mytasks-frames.jsx`.
            Icon(action.icon, size: 22, color: Theme.Color.appTextInverse)
                .frame(width: 60, height: 60)
                .background(magicGradient)
                .clipShape(Circle())
                .overlay(alignment: .topTrailing) { sparklesDisc }
                .pantopusShadow(.primary)
        }
    }

    /// 18pt white disc with an 11pt magic-violet sparkles glyph,
    /// inset 8pt from the top-right corner of the 60pt gradient FAB.
    private var sparklesDisc: some View {
        Icon(.sparkles, size: 11, strokeWidth: 2.6, color: Theme.Color.magic)
            .frame(width: 18, height: 18)
            .background(Theme.Color.appSurface)
            .clipShape(Circle())
            .padding(.top, Spacing.s2)
            .padding(.trailing, Spacing.s2)
    }

    /// 135° linear gradient from primary600 → primary700 used by the
    /// 60pt Magic Task FAB.
    private var magicGradient: LinearGradient {
        LinearGradient(
            colors: [Theme.Color.primary600, Theme.Color.primary700],
            startPoint: .topLeading,
            endPoint: .bottomTrailing
        )
    }

    /// Resolve the FAB's tint to a fill color. Default `.sky` keeps the
    /// pre-T6 sky-blue render; `.home` and `.business` swap to the
    /// matching identity tokens.
    /// Fills under white glyphs and labels: the `*Solid` twins, which stay deep in dark mode
    /// (`home` lightens to a pale green there, 1.9:1 under white).
    private var tintBackground: Color {
        switch action.tint {
        case .sky: Theme.Color.primarySolid
        case .home: Theme.Color.homeSolid
        case .business: Theme.Color.businessSolid
        }
    }
}

extension RowModel {
    /// A row's name for its controls ("More actions for …"): the title, or
    /// the start of the body when the row has no title (My posts rows lead
    /// with the post's text).
    var accessibleName: String {
        if !title.trimmingCharacters(in: .whitespaces).isEmpty { return title }
        let line = (body ?? "").split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty } ?? ""
        return line.count > 60 ? String(line.prefix(60)).trimmingCharacters(in: .whitespaces) + "…" : line
    }
}
