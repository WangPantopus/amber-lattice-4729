//
//  GigsFeedView.swift
//  Pantopus
//
//  Designed Gigs feed (T2.3). Three frames — populated (4-row category
//  mix), empty (briefcase circle + radius pill), loading (4 shimmer
//  rows). Category chips are per-category brand-colored when active.
//  Phase 1 adds the radius-suggestion banner, the realtime "new tasks"
//  pill, dismiss/hide undo toasts, and the sectioned browse frame.
//
//  On an iPad and the open iPhone Duo the feed takes the window's width: its
//  search, chips and filters stand in two rows over it, the sections are
//  grids of cards, and the list has the opened task beside it
//  (`GigsFeedBesideDetail`).
//

// swiftlint:disable file_length type_body_length

import SwiftUI

/// Gigs feed entry point. Reached from Hub → Gigs pillar.
public struct GigsFeedView: View {
    @State private var viewModel: GigsFeedViewModel
    @State private var showFilterSheet = false
    /// The task a draft had been posted as before, in its editor.
    @State private var edited: String?
    @State private var isEditing = false
    /// What the filter sheet was left with while the open task holds a question that wasn't sent: asked about once the
    /// sheet is gone, since both can't be up at once.
    @State private var pickedFilters: GigFilterCriteria?
    /// The room the bars over the feed are offered, and the Duo's fold where it runs down them.
    @State private var barsWidth: CGFloat = 0
    @State private var hinge: PlaceHinge?
    /// The task open beside the list on a big screen, or over it once the screen got narrow.
    @State private var openedItem = BesideForm<OpenedFeedItem>()
    @State private var opensBeside = false
    /// How many of the list's cards lie side by side, for the arrow keys.
    @State private var rowsAcross = 1
    /// Where a tap was going while a question typed in the open task wasn't sent.
    @State private var leaving: (@MainActor () -> Void)?
    /// "Find work for me" (`deal_agent`).
    @State private var work: OpenedPage?
    /// "Task alerts": one alert for several kinds of work.
    @State private var alerts: OpenedPage?
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.appSceneID) private var sceneID
    private let onOpenGig: @MainActor (String) -> Void
    private let onCompose: @MainActor (GigsCategory) -> Void
    private let onOpenMap: @MainActor (GigsCategory) -> Void
    private let onOpenSearch: @MainActor () -> Void
    private let onBack: (@MainActor () -> Void)?
    /// Feed-scope extras — a merged Support Train row, and the two
    /// quick links RN keeps under the scope chips.
    private let onOpenSupportTrain: @MainActor (String) -> Void
    private let onOpenMyTasks: (@MainActor () -> Void)?
    private let onOpenMySupportTrains: (@MainActor () -> Void)?
    private var backAnswersEscape = false

    /// Two inits instead of a single `viewModel: GigsFeedViewModel =
    /// GigsFeedViewModel()` default: the Xcode 16.4 / Swift 6.1.2 compiler
    /// crashes in SILGen when emitting the default-argument generator for a
    /// defaulted `@MainActor` view-model whose own initializer carries
    /// `@MainActor` closure defaults (rdar-class SILGen bug). Constructing the
    /// view-model in the convenience init's body avoids that code path while
    /// keeping `GigsFeedView()` behaviourally identical.
    init(
        viewModel: GigsFeedViewModel,
        onOpenGig: @escaping @MainActor (String) -> Void = { _ in },
        onCompose: @escaping @MainActor (GigsCategory) -> Void = { _ in },
        onOpenMap: @escaping @MainActor (GigsCategory) -> Void = { _ in },
        onOpenSearch: @escaping @MainActor () -> Void = {},
        onBack: (@MainActor () -> Void)? = nil,
        onOpenSupportTrain: @escaping @MainActor (String) -> Void = { _ in },
        onOpenMyTasks: (@MainActor () -> Void)? = nil,
        onOpenMySupportTrains: (@MainActor () -> Void)? = nil
    ) {
        _viewModel = State(initialValue: viewModel)
        self.onOpenGig = onOpenGig
        self.onCompose = onCompose
        self.onOpenMap = onOpenMap
        self.onOpenSearch = onOpenSearch
        self.onBack = onBack
        self.onOpenSupportTrain = onOpenSupportTrain
        self.onOpenMyTasks = onOpenMyTasks
        self.onOpenMySupportTrains = onOpenMySupportTrains
    }

    init(
        onOpenGig: @escaping @MainActor (String) -> Void = { _ in },
        onCompose: @escaping @MainActor (GigsCategory) -> Void = { _ in },
        onOpenMap: @escaping @MainActor (GigsCategory) -> Void = { _ in },
        onOpenSearch: @escaping @MainActor () -> Void = {},
        onBack: (@MainActor () -> Void)? = nil,
        onOpenSupportTrain: @escaping @MainActor (String) -> Void = { _ in },
        onOpenMyTasks: (@MainActor () -> Void)? = nil,
        onOpenMySupportTrains: (@MainActor () -> Void)? = nil
    ) {
        self.init(
            viewModel: GigsFeedViewModel(),
            onOpenGig: onOpenGig,
            onCompose: onCompose,
            onOpenMap: onOpenMap,
            onOpenSearch: onOpenSearch,
            onBack: onBack,
            onOpenSupportTrain: onOpenSupportTrain,
            onOpenMyTasks: onOpenMyTasks,
            onOpenMySupportTrains: onOpenMySupportTrains
        )
    }

    public var body: some View {
        ZStack(alignment: .bottomTrailing) {
            VStack(spacing: Spacing.s0) {
                topBar
                // The list's own bars go with it while the open task covers it.
                bars
                    .frame(height: isListCovered ? 0 : nil, alignment: .top)
                    .opacity(isListCovered ? 0 : 1)
                    .allowsHitTesting(!isListCovered)
                    .accessibilityHidden(isListCovered)
                if let suggestion = viewModel.radiusSuggestion, !isListCovered {
                    notice(radiusSuggestionBanner(suggestion))
                }
                if viewModel.showsDraftBanner, !isListCovered {
                    notice(draftBanner)
                }
                if DealAgentFlags.shared.isOn, !isListCovered { notice(findWork) }
                content
            }
            .background(Theme.Color.appBg)
            // The list on a big screen has the button in its own corner, beside the open task.
            if !showsListOnBigScreen { postButton }
        }
        // The sections' cards and a task beside the list take the window's width, not the reading column's.
        .readableColumnWidens(
            from: WideLayout.isBigScreen && !dynamicTypeSize.isAccessibilitySize ? WideLayout.minimumScreenWidth : .infinity
        )
        .asksBeforeDiscarding($openedItem, replacesBack: false) {
            openedItem.close()
            leaving?()
            leaving = nil
        }
        .swipeBackDisabled(openedItem.hasChanges)
        // A page pushed over the feed keeps its own keys, and Esc leaves a text box first.
        .closesOnEscape(enabled: backAnswersEscape && onBack != nil && !TextEditingState.shared.isEditing(in: sceneID)) {
            if let onBack { leaveTask(onBack) }
        }
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .navigationDestination(item: $work) { _ in
            FindWorkScreen { work = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage("work")
        }
        .navigationDestination(item: $alerts) { _ in
            TaskAlertsView { saved in
                alerts = nil
                if let saved { viewModel.toast = saved }
            }
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            .pushedPage("alerts")
        }
        .task {
            await viewModel.load()
            viewModel.startRealtime()
        }
        .onDisappear { viewModel.stopRealtime() }
        .sheet(isPresented: $showFilterSheet, onDismiss: applyPickedFilters) {
            GigFilterSheet(
                criteria: viewModel.filters,
                // Nothing typed, always so on a phone: read at once.
                onApply: { criteria in
                    if openedItem.hasChanges { pickedFilters = criteria } else { Task { await viewModel.applyFilters(criteria) } }
                },
                onClose: { showFilterSheet = false },
                onSaveSearch: { criteria in
                    // Close first so the feed's toast overlay is visible.
                    showFilterSheet = false
                    Task { await viewModel.saveSearch(criteria: criteria) }
                }
            )
        }
        .overlay(alignment: .bottom) { if !showsListOnBigScreen { undoOverlay } }
        .overlay(alignment: .bottom) { if !showsListOnBigScreen { toastOverlay } }
        .changesTask($isEditing, gigId: edited) { await viewModel.refresh() }
        .asksAboutDraft($viewModel.draftMaybeThere, onOpenMyTasks: onOpenMyTasks) { draft in
            Task { await viewModel.postPendingDraft(id: draft, evenIfThere: true) }
        }
        .accessibilityIdentifier("gigsFeed")
        .offersKeys(
            search: AppCommandAction(title: "Search Gigs") { onOpenSearch() },
            create: AppCommandAction(title: "Post a Task") { onCompose(viewModel.activeCategory) }
        )
    }

    /// For the feed opened over a tab: Esc does what its Back does.
    func closingOnEscape() -> Self {
        var feed = self
        feed.backAnswersEscape = true
        return feed
    }

    // MARK: - The task open beside the list

    /// Goes on at once, or first asks about a question typed in the open task and not sent.
    private func leaveTask(_ go: @escaping @MainActor () -> Void) {
        leaving = go
        guard openedItem.canLeave() else { return }
        leaving = nil
        go()
    }

    /// The filter sheet is gone: the picked filters may put the sections in the list's place, and the open task with it.
    private func applyPickedFilters() {
        guard let picked = pickedFilters else { return }
        pickedFilters = nil
        leaveTask { Task { await viewModel.applyFilters(picked) } }
    }

    private var isListCovered: Bool {
        showsListOnBigScreen && openedItem.item != nil && !opensBeside
    }

    // MARK: - The bars over the feed

    /// The search with the scope chips after it, and the categories with sort and filters after them, instead of a
    /// phone's five rows, which would leave the feed half a Duo's height.
    private var barsInRows: Bool {
        FoldClearRowRoom.fits(width: barsWidth, dynamicTypeSize: dynamicTypeSize)
    }

    private var bars: some View {
        VStack(spacing: Spacing.s0) {
            FoldClearRow(inRow: barsInRows, hinge: hinge, widestLeading: FoldClearRowRoom.widestSearch) {
                searchBar
            } trailing: {
                scopeChipRow
            }
            if !barsInRows {
                quickLinksRow
            }
            FoldClearRow(inRow: barsInRows, hinge: hinge, hugsTrailing: true) {
                categoryChipRow
            } trailing: {
                sortFilterRow
            }
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { barsWidth = $0 }
        .readsPlaceHinge($hinge)
    }

    /// A notice under the bars: on a big screen no wider than keeps its button near its words, on one side of the Duo's
    /// fold.
    private func notice(_ banner: some View) -> some View {
        let widest = WideLayout.isBigScreen ? hinge?.minX ?? FoldClearRowRoom.widestSearch : nil
        return banner
            .frame(maxWidth: widest)
            .frame(maxWidth: widest == nil ? nil : .infinity, alignment: .leading)
    }

    // MARK: - Radius suggestion banner (B)

    private func radiusSuggestionBanner(_ suggestion: GigsRadiusSuggestion) -> some View {
        let noun = suggestion.resultCount == 1 ? "task" : "tasks"
        return HStack(spacing: Spacing.s2) {
            Icon(.mapPin, size: 13, strokeWidth: 2.2, color: Theme.Color.primaryInk)
            Text("Only \(suggestion.resultCount) \(noun) within \(Self.radiusLabel(suggestion.currentMiles))")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.primaryInk)
                .lineLimit(1)
            Spacer(minLength: Spacing.s1)
            Button {
                Task { await viewModel.expandRadius() }
            } label: {
                Text("Search \(Self.radiusLabel(suggestion.suggestedMiles))")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.Color.primaryInk)
                    .frame(minHeight: 32)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("gigsFeed.radiusSuggestion.accept")
            Button {
                viewModel.dismissRadiusSuggestion()
            } label: {
                Icon(.x, size: 13, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                    .frame(width: 28, height: 28)
                    .contentShape(Rectangle())
                    .pointerHighlight(cornerRadius: Radii.sm)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Dismiss")
            .accessibilityIdentifier("gigsFeed.radiusSuggestion.dismiss")
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 6)
        .background(Theme.Color.primary50)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .padding(.horizontal, Spacing.s3)
        .padding(.bottom, Spacing.s2)
        .accessibilityIdentifier("gigsFeed.radiusSuggestion")
    }

    // MARK: - P6c Offline draft banner

    /// Slim "N draft(s) waiting — Post now / Discard" strip shown when
    /// the user is back online with composer drafts queued offline.
    private var draftBanner: some View {
        let count = viewModel.pendingDraftCount
        return HStack(spacing: Spacing.s2) {
            Icon(.fileText, size: 13, strokeWidth: 2.2, color: Theme.Color.warning)
            Text("\(count) draft\(count == 1 ? "" : "s") waiting")
                .font(.system(size: 12, weight: .medium))
                .foregroundStyle(Theme.Color.warning)
                .lineLimit(1)
            Spacer(minLength: Spacing.s1)
            Button {
                if GigScopeFlags.shared.isOn {
                    // Nothing is posted from here: the composer opens it, and its last step posts it.
                    GigDraftQueue.shared.opensNext = GigDraftQueue.shared.drafts.first?.id
                    onCompose(.all)
                } else {
                    Task { await viewModel.postPendingDraft() }
                }
            } label: {
                Text(GigScopeFlags.shared.isOn ? "Go on" : "Post now")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.Color.warning)
                    .frame(minHeight: 32)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .disabled(viewModel.isPostingDraft)
            .accessibilityIdentifier("gigsFeed.draftBanner.post")
            Button {
                viewModel.discardPendingDraft()
            } label: {
                Text("Discard")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .frame(minHeight: 32)
                    .contentShape(Rectangle())
                    .pointerHighlightsWords()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("gigsFeed.draftBanner.discard")
        }
        .padding(.horizontal, Spacing.s3)
        .padding(.vertical, 6)
        .background(Theme.Color.warningBg)
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .padding(.horizontal, Spacing.s3)
        .padding(.bottom, Spacing.s2)
        .accessibilityIdentifier("gigsFeed.draftBanner")
    }

    // MARK: - New tasks banner (E)

    @ViewBuilder private var newTasksBanner: some View {
        if viewModel.newTaskCount > 0, !isLoadingState {
            Button {
                Task { await viewModel.refreshFromBanner() }
            } label: {
                HStack(spacing: 6) {
                    Icon(.refreshCw, size: 12, strokeWidth: 2.4, color: Theme.Color.appTextInverse)
                    Text("\(viewModel.newTaskCount) new \(viewModel.newTaskCount == 1 ? "task" : "tasks") — tap to refresh")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .padding(.horizontal, 14)
                .frame(height: 34)
                .background(Theme.Color.primarySolid)
                .clipShape(Capsule())
                .shadow(color: Theme.Color.primary600.opacity(0.30), radius: 6, x: 0, y: 4)
                .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .padding(.top, Spacing.s2)
            .accessibilityIdentifier("gigsFeed.newTasksBanner")
            // Half folded like a book, on one side of the Duo's fold.
            .frame(maxWidth: .infinity)
            .besideFold()
        }
    }

    private var isLoadingState: Bool {
        if case .loading = viewModel.state { return true }
        return false
    }

    // MARK: - Undo + error toasts (D)

    @ViewBuilder private var undoOverlay: some View {
        if let undo = viewModel.pendingUndo {
            HStack(spacing: Spacing.s3) {
                Text(undo.message)
                    .pantopusTextStyle(.small)
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .lineLimit(1)
                Button {
                    Task { await viewModel.undoPendingRemoval() }
                } label: {
                    Text("Undo")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                        .underline()
                        .frame(minHeight: 32)
                        .contentShape(Rectangle())
                        .pointerHighlightsWords()
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("gigsFeed.undoButton")
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.vertical, Spacing.s2)
            .background(Theme.Color.appText.opacity(0.92))
            .clipShape(RoundedRectangle(cornerRadius: Radii.pill))
            // Dark under white words in dark mode too (appText is near white there).
            .environment(\.colorScheme, .light)
            .padding(.bottom, Spacing.s8)
            .transition(.move(edge: .bottom).combined(with: .opacity))
            .task(id: undo.id) {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                viewModel.expireUndo(undo.id)
            }
            .accessibilityIdentifier("gigsFeed.undoToast")
            .frame(maxWidth: .infinity)
            .besideFold()
        }
    }

    private func draftAction(_ toast: ToastMessage) -> ToastAction? {
        guard let button = viewModel.draftToast, button.toastId == toast.id else { return nil }
        switch button.act {
        case let .open(gigId, canEdit):
            return ToastAction(title: canEdit ? "Edit task" : "View task", accessibilityIdentifier: "gigsFeed.toast.open") {
                viewModel.toast = nil
                if canEdit { (edited, isEditing) = (gigId, true) } else { onOpenGig(gigId) }
            }
        case let .tryAgain(draftId):
            return ToastAction(title: "Try again", accessibilityIdentifier: "gigsFeed.toast.tryAgain") {
                viewModel.toast = nil
                Task { await viewModel.postPendingDraft(id: draftId) }
            }
        }
    }

    @ViewBuilder private var toastOverlay: some View {
        if let toast = viewModel.toast {
            ToastView(message: toast, action: draftAction(toast))
                .padding(.bottom, Spacing.s8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .dismissToast(after: toast, minimum: 2.5) {
                    viewModel.toast = nil
                }
                .accessibilityIdentifier("gigsFeed.toast")
        }
    }

    // MARK: - Top bar

    private var topBar: some View {
        HStack(spacing: Spacing.s1) {
            if let onBack {
                Button { leaveTask(onBack) } label: {
                    Icon(.chevronLeft, size: 22, color: Theme.Color.appText)
                        .frame(width: 36, height: 36)
                        .hitArea(horizontal: 4, vertical: 4)
                        .pointerHighlight()
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Back")
                .accessibilityIdentifier("gigsBackButton")
            }
            Text("Tasks")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: Spacing.s0)
            if barsInRows {
                HStack(spacing: Spacing.s2) { quickLinks }
                    .padding(.trailing, Spacing.s3)
            }
            GigsViewModeToggle { onOpenMap(viewModel.activeCategory) }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.vertical, Spacing.s2)
        .background(Theme.Color.appBg)
        // On an iPad the bar runs the window's width: Back in its top-left corner, the map switch in its top-right.
        .topBarSpansWindow()
    }

    // MARK: - Search

    private var searchBar: some View {
        Button(action: onOpenSearch) {
            HStack(spacing: 10) {
                Icon(.search, size: 17, color: Theme.Color.appTextSecondary)
                Text("Search tasks, skills, areas…")
                    .font(.system(size: 13.5, weight: .medium))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                Spacer()
            }
            .padding(.horizontal, 14)
            .frame(height: 44)
            .background(Theme.Color.appSurfaceSunken)
            .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .pointerLift(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s4)
        .padding(.top, Spacing.s1)
        .accessibilityIdentifier("gigsSearchBar")
    }

    // MARK: - Feed scope (All / Tasks / Support Trains)

    /// RN's three scope chips above the category row (`gigs.tsx:398-421`).
    private var scopeChipRow: some View {
        HStack(spacing: Spacing.s2) {
            ForEach(GigsFeedScope.allCases) { scope in
                let active = viewModel.feedScope == scope
                Button {
                    leaveTask { Task { await viewModel.selectScope(scope) } }
                } label: {
                    Text(scope.label)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(active ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                        .padding(.horizontal, 14)
                        .frame(height: 32)
                        .background(active ? Theme.Color.primarySolid : Theme.Color.appSurfaceSunken)
                        .overlay(
                            RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                                .stroke(active ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 1)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
                        .pointerLift(cornerRadius: Radii.pill)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(active ? "\(scope.label), selected" : scope.label)
                .accessibilityIdentifier("gigsFeed.scope.\(scope.rawValue)")
            }
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s4)
        // Level with the search box where the two share a row.
        .padding(.top, barsInRows ? Spacing.s1 : Spacing.s2)
        .accessibilityIdentifier("gigsFeed.scopeChips")
    }

    /// "My Tasks · My Support Trains · Task alerts".
    private var quickLinksRow: some View {
        HStack(spacing: Spacing.s2) {
            quickLinks
            Spacer(minLength: Spacing.s0)
        }
        .padding(.horizontal, Spacing.s4)
        .accessibilityIdentifier("gigsFeed.quickLinks")
    }

    /// The links, under the scope chips or in the top bar of a big screen.
    @ViewBuilder private var quickLinks: some View {
        if let onOpenMyTasks {
            quickLink("My Tasks", identifier: "myTasks", action: onOpenMyTasks)
            quickLinkDot
        }
        if let onOpenMySupportTrains {
            quickLink("My Support Trains", identifier: "mySupportTrains", action: onOpenMySupportTrains)
            quickLinkDot
        }
        quickLink("Task alerts", identifier: "taskAlerts") { alerts = OpenedPage() }
    }

    private var quickLinkDot: some View {
        Text("·")
            .font(.system(size: 12.5))
            .foregroundStyle(Theme.Color.appTextMuted)
            .accessibilityHidden(true)
    }

    private func quickLink(_ title: String, identifier: String, action: @escaping @MainActor () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.system(size: 12.5, weight: .semibold))
                .foregroundStyle(Theme.Color.primaryInk)
                .lineLimit(1)
                .frame(minHeight: 32)
                .contentShape(Rectangle())
                .pointerHighlightsWords()
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("gigsFeed.quickLink.\(identifier)")
    }

    /// "Find work for me": Pantopus looks for jobs that fit, and the person chooses which bids to send.
    private var findWork: some View {
        Button { work = OpenedPage() } label: {
            HStack(spacing: Spacing.s2) {
                Icon(.wrench, size: 14, strokeWidth: 2.2, color: Theme.Color.primaryInk)
                    .accessibilityHidden(true)
                Text("Find work for me")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.primaryInk)
                Spacer(minLength: Spacing.s1)
                Icon(.chevronRight, size: 14, strokeWidth: 2.25, color: Theme.Color.primaryInk)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, Spacing.s3)
            .frame(minHeight: 44)
            .background(Theme.Color.primary50, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            .contentShape(Rectangle())
            .pointerCardHover(cornerRadius: Radii.md)
        }
        .buttonStyle(.plain)
        .padding(.horizontal, Spacing.s3)
        .padding(.bottom, Spacing.s2)
        .accessibilityIdentifier("gigsFeed.findWork")
    }

    // MARK: - Category chip row

    private var categoryChipRow: some View {
        GigsCategoryChipRow(active: viewModel.activeCategory) { category in
            leaveTask { Task { await viewModel.selectCategory(category) } }
        }
    }

    // MARK: - Sort + filter

    private var sortFilterRow: some View {
        HStack {
            if !viewModel.isBrowseMode {
                Menu {
                    ForEach(GigsSort.allCases) { sort in
                        Button {
                            Task { await viewModel.selectSort(sort) }
                        } label: {
                            if sort == viewModel.activeSort {
                                Label(sort.label, systemImage: "checkmark")
                            } else {
                                Text(sort.label)
                            }
                        }
                    }
                } label: {
                    HStack(spacing: 5) {
                        Text("Sort:")
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                        Text(viewModel.activeSort.label)
                            .font(.system(size: 12.5, weight: .semibold))
                            .foregroundStyle(Theme.Color.appTextStrong)
                        Icon(.chevronDown, size: 13, strokeWidth: 2.4, color: Theme.Color.appTextStrong)
                    }
                    .pointerHighlight(outset: Spacing.s2)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("gigsSortMenu")
            }
            Spacer()
            GigsFilterButton(activeCount: viewModel.activeFilterCount) {
                showFilterSheet = true
            }
        }
        .padding(.horizontal, Spacing.s4)
        // Level with the categories where the two share a row.
        .padding(.bottom, barsInRows ? Spacing.s0 : Spacing.s2)
    }

    // MARK: - Content frames

    /// The list, not the sections, on a device that may have a big screen: the opened task stands beside it.
    private var showsListOnBigScreen: Bool {
        guard WideLayout.mayBeBigScreen else { return false }
        switch viewModel.state {
        case .browse: return false
        case .loading: return !viewModel.isBrowseMode
        case .loaded, .empty, .error: return true
        }
    }

    @ViewBuilder private var content: some View {
        if showsListOnBigScreen {
            GigsFeedBesideDetail(
                viewModel: viewModel,
                onOpenGig: onOpenGig,
                onOpenSupportTrain: onOpenSupportTrain,
                beside: $openedItem,
                isBeside: $opensBeside
            ) { opener in
                feed(opener)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    // In the list's own corner: never over the open task's buttons.
                    .overlay(alignment: .bottomTrailing) { postButton }
                    // What the list has to say stays over it, the button too, and off the open task's buttons.
                    .overlay(alignment: .bottom) { undoOverlay }
                    .overlay(alignment: .bottom) { toastOverlay }
            }
        } else {
            feed(nil)
        }
    }

    private var postButton: some View {
        FeedComposeFAB(accessibilityLabel: "Post a task") { onCompose(viewModel.activeCategory) }
            .padding(.trailing, Spacing.s4)
            .padding(.bottom, Spacing.s10)
    }

    /// `opener`: how a row opens on a big screen; nil on phones, where it pushes.
    private func feed(_ opener: GigsFeedRowOpener?) -> some View {
        Group {
            switch viewModel.state {
            case .loading: loadingFrame
            case let .empty(empty): emptyFrame(empty)
            case .loaded: populatedFrame(viewModel.feedRows, opener: opener)
            case let .browse(browse): browseFrame(browse)
            case let .error(message): errorFrame(message: message)
            }
        }
        .overlay(alignment: .top) { newTasksBanner }
    }

    @ViewBuilder private var loadingFrame: some View {
        if viewModel.isBrowseMode {
            GigsBrowseSkeleton()
        } else if WideLayout.mayBeBigScreen {
            ScrollView {
                FoldClearGrid(phone: 1, minimum: Self.narrowestRow, spacing: Spacing.s2) {
                    ForEach(0..<(WideLayout.isBigScreen ? 6 : 4), id: \.self) { index in
                        FeedSkeletonCard(withTitle: index == 1)
                    }
                }
                .padding(.horizontal, GigsFeedMargin.cards)
                .padding(.vertical, Spacing.s3)
            }
            .accessibilityIdentifier("gigsFeedLoading")
        } else {
            ScrollView {
                VStack(spacing: Spacing.s2) {
                    FeedSkeletonCard()
                    FeedSkeletonCard(withTitle: true)
                    FeedSkeletonCard()
                    FeedSkeletonCard()
                }
                .padding(Spacing.s3)
            }
            .accessibilityIdentifier("gigsFeedLoading")
        }
    }

    private func browseFrame(_ browse: GigsBrowseContent) -> some View {
        GigsBrowseSectionsView(
            content: browse,
            onOpenGig: onOpenGig,
            onSeeAll: { sort in Task { await viewModel.showAllFromBrowse(sort: sort) } },
            onSeeAllQuickJobs: { Task { await viewModel.showAllQuickJobs() } },
            onSelectCategory: { category in Task { await viewModel.selectCategory(category) } },
            onRefresh: { await viewModel.refresh() }
        )
    }

    /// The Support Trains scope explains an empty list it didn't search
    /// (no location) or couldn't load, instead of "none nearby".
    private var trainsNotice: SupportTrainsNotice? {
        viewModel.feedScope == .supportTrains ? viewModel.supportTrainsNotice : nil
    }

    private func emptyFrame(_ empty: GigsFeedEmpty) -> some View {
        VStack(spacing: Spacing.s3) {
            Icon(.briefcase, size: 32, strokeWidth: 1.8, color: Theme.Color.primaryInk)
                .frame(width: 72, height: 72)
                .background(Theme.Color.primary50)
                .clipShape(Circle())
            Text(trainsNotice?.headline ?? viewModel.feedScope.emptyHeadline)
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(trainsNotice?.body ?? viewModel.feedScope.emptyBody)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 260)
            Button {
                if trainsNotice == .failed {
                    Task { await viewModel.refresh() }
                } else {
                    onCompose(viewModel.activeCategory)
                }
            } label: {
                HStack(spacing: Spacing.s2) {
                    Icon(
                        trainsNotice == .failed ? .refreshCw : .pencil,
                        size: 15,
                        strokeWidth: 2.4,
                        color: Theme.Color.appTextInverse
                    )
                    Text(trainsNotice == .failed ? "Try again" : "Post a task")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(Theme.Color.appTextInverse)
                }
                .padding(.horizontal, 22)
                .frame(height: 44)
                .background(Theme.Color.primarySolid)
                .clipShape(Capsule())
                .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("gigsEmptyPostTask")
            radiusHint(empty.radiusMiles)
                .padding(.top, Spacing.s4)
        }
        .padding(Spacing.s5)
        // Half folded like a book, the button keeps beside the fold instead of on the crease.
        .centeredClearOfFold()
        .accessibilityIdentifier("gigsFeedEmpty")
    }

    private func radiusHint(_ miles: Double) -> some View {
        HStack(spacing: Spacing.s2) {
            Icon(.mapPin, size: 13, color: Theme.Color.appTextMuted)
            Group {
                Text("Within ")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    + Text(Self.radiusLabel(miles))
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextStrong)
                    + Text(" · widen in filter")
                    .font(.system(size: 11.5))
                    .foregroundStyle(Theme.Color.appTextSecondary)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.md, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
    }

    private static func radiusLabel(_ miles: Double) -> String {
        if miles.truncatingRemainder(dividingBy: 1) == 0 {
            return "\(Int(miles)) mi"
        }
        return String(format: "%.1f mi", miles)
    }

    /// The narrowest a row's card gets where the list has room for two across (the Duo held upright, half an iPad): a
    /// phone's card, nearly. A list with a task beside it is narrower than two of them.
    private static let narrowestRow: CGFloat = 300

    private func populatedFrame(_ rows: [GigsFeedRow], opener: GigsFeedRowOpener?) -> some View {
        ScrollView {
            if let opener {
                FoldClearGrid(phone: 1, minimum: Self.narrowestRow, spacing: Spacing.s2, cardsAcross: $rowsAcross) {
                    ForEach(rows) { row in
                        feedRow(row, opener: opener)
                            .listKeyHighlight(row.id, cornerRadius: Radii.xl)
                            // As the last one shows, so ↓ goes on into the next page.
                            .onAppear { if row.id == rows.last?.id { Task { await viewModel.loadMore() } } }
                    }
                    if viewModel.hasMore {
                        loadMoreFooter
                    }
                }
                .padding(.horizontal, GigsFeedMargin.cards)
                .padding(.top, Spacing.s1)
                .padding(.bottom, 110 + Spacing.s2)
            } else {
                LazyVStack(spacing: Spacing.s2) {
                    ForEach(rows) { row in
                        feedRow(row, opener: nil)
                    }
                    if viewModel.hasMore {
                        loadMoreFooter
                    }
                    Spacer(minLength: 110)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.top, Spacing.s1)
            }
        }
        .refreshable { await viewModel.refresh() }
        .accessibilityIdentifier("gigsFeedList")
        .listKeys(rows, across: rowsAcross, opened: opener?.openedRowID) { opener?.open(OpenedFeedItem($0)) }
    }

    @ViewBuilder private func feedRow(_ row: GigsFeedRow, opener: GigsFeedRowOpener?) -> some View {
        let isOpen = opener?.isOpen(row) == true
        switch row {
        case let .gig(content, _):
            Button {
                if let opener { opener.open(OpenedFeedItem(row)) } else { onOpenGig(content.id) }
            } label: {
                GigRow(content: content, fillsHeight: opener != nil)
                    .modifier(OpenedRowOutline(isOpen: isOpen, color: content.category.color))
            }
            .buttonStyle(.plain)
            .contextMenu { rowMenu(content) }
            .accessibilityAddTraits(isOpen ? .isSelected : [])
            .accessibilityIdentifier("gigsRow_\(content.id)")
        case let .supportTrain(content, _):
            Button {
                if let opener { opener.open(OpenedFeedItem(row)) } else { onOpenSupportTrain(content.id) }
            } label: {
                SupportTrainFeedRow(content: content, fillsHeight: opener != nil)
                    .modifier(OpenedRowOutline(isOpen: isOpen, color: Theme.Color.primary600))
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isOpen ? .isSelected : [])
            .accessibilityIdentifier("gigsSupportTrainRow_\(content.id)")
        }
    }

    /// Infinite-scroll footer. Appearing at the bottom of the list kicks
    /// the next `GET /api/gigs` page; while it is in flight the footer
    /// renders a skeleton row so the loading state mirrors the loaded
    /// geometry instead of a bare spinner.
    private var loadMoreFooter: some View {
        VStack(spacing: Spacing.s2) {
            if viewModel.isLoadingMore {
                FeedSkeletonCard()
                    .accessibilityIdentifier("gigsFeedLoadingMore")
            }
            Color.clear
                .frame(height: 1)
                .onAppear { Task { await viewModel.loadMore() } }
                .accessibilityIdentifier("gigsFeedLoadMore")
        }
    }

    /// Long-press menu on a feed row — "Not interested" + "Hide all
    /// <Category>", both optimistic with a 5s undo toast.
    @ViewBuilder private func rowMenu(_ row: GigCardContent) -> some View {
        Button(role: .destructive) {
            Task { await viewModel.dismissGig(id: row.id) }
        } label: {
            Label("Not interested", systemImage: "eye.slash")
        }
        .accessibilityIdentifier("gigsRow_\(row.id)_notInterested")
        Button(role: .destructive) {
            Task { await viewModel.hideCategory(ofGigId: row.id) }
        } label: {
            Label("Hide all \(row.category.label)", systemImage: "rectangle.stack.badge.minus")
        }
        .accessibilityIdentifier("gigsRow_\(row.id)_hideCategory")
    }

    private func errorFrame(message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Icon(.alertCircle, size: 40, color: Theme.Color.error)
            Text("Couldn't load Gigs")
                .font(.system(size: 18, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 13.5))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            Button {
                Task { await viewModel.refresh() }
            } label: {
                Text("Try again")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.appTextInverse)
                    .padding(.horizontal, 22)
                    .frame(height: 44)
                    .background(Theme.Color.primarySolid)
                    .clipShape(Capsule())
                    .pointerLift(cornerRadius: Radii.pill)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("gigsFeedRetry")
        }
        .padding(Spacing.s5)
        // Half folded like a book, the button keeps beside the fold instead of on the crease.
        .centeredClearOfFold()
        .accessibilityIdentifier("gigsFeedError")
    }
}

/// One gig row — category chip + meta line, 2-line title, 2-line body,
/// price, amber bid pill (hidden at 0 with "Be the first" affordance),
/// right-aligned distance. Reused by the Gig Search results list.
struct GigRow: View {
    let content: GigCardContent
    /// As tall as its row of a grid, the price at the foot (a big screen's sections). A list's row is as tall as its words.
    var fillsHeight = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: Spacing.s2) {
                CategoryChip(category: content.category)
                if content.isUrgent {
                    UrgentChip()
                }
                if !content.metaLine.isEmpty {
                    Text(content.metaLine)
                        .font(.system(size: 10))
                        .foregroundStyle(Theme.Color.appTextSecondary)
                        .lineLimit(1)
                }
                Spacer()
            }
            Text(content.title)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(Theme.Color.appText)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                // Beside words that take what a grid's row has left, a title of two lines would be given one.
                .fixedSize(horizontal: false, vertical: true)
            Text(content.body)
                .pantopusTextStyle(.caption)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .frame(maxHeight: fillsHeight ? .infinity : nil, alignment: .top)
            HStack(spacing: 10) {
                Text(content.price)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(Theme.Color.primaryInk)
                if let bidCount = content.bidCount {
                    if bidCount > 0 {
                        BidPill(count: bidCount, noun: content.hasPostersPrice ? "offer" : "bid")
                    } else {
                        BeTheFirstPill()
                    }
                }
                Spacer()
                if let distance = content.distanceLabel {
                    HStack(spacing: 3) {
                        Icon(.mapPin, size: 11, strokeWidth: 2, color: Theme.Color.appTextSecondary)
                        Text(distance)
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
            }
            .padding(.top, 6)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, maxHeight: fillsHeight ? .infinity : nil, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
    }
}

/// One nearby Support Train row interleaved into the Tasks feed.
/// Mirrors RN `components/gig-browse/SupportTrainRow.tsx`.
struct SupportTrainFeedRow: View {
    let content: SupportTrainRowContent
    /// As tall as its row of a grid (`GigRow.fillsHeight`).
    var fillsHeight = false

    var body: some View {
        HStack(spacing: Spacing.s3) {
            Icon(.heart, size: 22, strokeWidth: 2, color: Theme.Color.primaryInk)
                .frame(width: 44, height: 44)
                .background(Theme.Color.appSurfaceSunken)
                .clipShape(RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
            VStack(alignment: .leading, spacing: 4) {
                Text(content.title)
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(Theme.Color.appText)
                    .lineLimit(1)
                HStack(spacing: Spacing.s2) {
                    Text("SUPPORT TRAIN")
                        .font(.system(size: 9, weight: .bold))
                        .kerning(0.5)
                        .foregroundStyle(Theme.Color.primary700)
                        .padding(.horizontal, Spacing.s2)
                        .padding(.vertical, 2)
                        .background(Theme.Color.primary50)
                        .clipShape(Capsule())
                    if !content.metaLine.isEmpty {
                        Text(content.metaLine)
                            .font(.system(size: 10))
                            .foregroundStyle(Theme.Color.appTextSecondary)
                            .lineLimit(1)
                    }
                }
                Text(content.subtitle)
                    .pantopusTextStyle(.caption)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .lineLimit(1)
            }
            Spacer(minLength: Spacing.s1)
            Icon(.chevronRight, size: 16, strokeWidth: 2, color: Theme.Color.appTextMuted)
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, maxHeight: fillsHeight ? .infinity : nil, alignment: .leading)
        .background(Theme.Color.appSurface)
        .overlay(
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: Radii.xl, style: .continuous))
    }
}

/// The row whose task is open beside the list, marked as the Tasks search marks its own, and the pointer's tint over any.
private struct OpenedRowOutline: ViewModifier {
    let isOpen: Bool
    let color: Color

    func body(content: Content) -> some View {
        content
            .overlay {
                if isOpen {
                    RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                        .strokeBorder(color, lineWidth: 2)
                }
            }
            .pointerCardHover(cornerRadius: Radii.xl)
    }
}

/// The room beside the feed's cards.
@MainActor
enum GigsFeedMargin {
    /// The bars' own margin on a big screen, so the cards line up under them; a phone's cards run a little wider.
    static var cards: CGFloat {
        WideLayout.isBigScreen ? Spacing.s4 : Spacing.s3
    }
}

/// Sort+filter row affordance opening the Gig filter sheet. Shows the
/// active filter count when filters are applied.
private struct GigsFilterButton: View {
    let activeCount: Int
    let onTap: () -> Void

    var body: some View {
        let active = activeCount > 0
        return Button(action: onTap) {
            HStack(spacing: 5) {
                Icon(
                    .slidersHorizontal,
                    size: 11,
                    strokeWidth: 2.4,
                    color: active ? Theme.Color.primary700 : Theme.Color.appTextSecondary
                )
                Text(active ? "\(activeCount) filters" : "Filters")
                    .font(.system(size: 11.5, weight: .bold))
                    .foregroundStyle(active ? Theme.Color.primary700 : Theme.Color.appTextSecondary)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, Spacing.s1)
            .background(active ? Theme.Color.primary50 : Theme.Color.appSurface)
            .overlay(
                RoundedRectangle(cornerRadius: Radii.pill, style: .continuous)
                    .stroke(active ? Theme.Color.primary100 : Theme.Color.appBorder, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
            .pointerLift(cornerRadius: Radii.pill)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(active ? "Filters, \(activeCount) active" : "Filters")
        .accessibilityIdentifier("gigsFiltersButton")
    }
}

/// List/Map view-mode toggle for the Gigs feed top bar. "List" is the
/// active segment; tapping "Map" pushes the Tasks map (which returns to
/// the feed via its floating-pill chevron).
private struct GigsViewModeToggle: View {
    let onOpenMap: () -> Void

    var body: some View {
        HStack(spacing: 2) {
            segment(icon: .menu, label: "List", active: true) {}
            segment(icon: .map, label: "Map", active: false, action: onOpenMap)
        }
        .padding(2)
        .background(Theme.Color.appSurfaceSunken)
        .clipShape(Capsule())
        .accessibilityIdentifier("gigsViewModeToggle")
    }

    private func segment(
        icon: PantopusIcon,
        label: String,
        active: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 5) {
                Icon(
                    icon,
                    size: 14,
                    strokeWidth: 2.2,
                    color: active ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary
                )
                Text(label)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(active ? Theme.Color.appTextInverse : Theme.Color.appTextSecondary)
                    .lineLimit(1)
                    .fixedSize()
            }
            .padding(.horizontal, Spacing.s3)
            .frame(height: 32)
            .background(active ? Theme.Color.primarySolid : Color.clear)
            .clipShape(Capsule())
            .pointerClickArea()
            .pointerControl(filled: active, cornerRadius: Radii.pill)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(active ? "\(label) view, selected" : "\(label) view")
        .accessibilityIdentifier("gigsViewMode_\(label.lowercased())")
    }
}

private struct CategoryChip: View {
    let category: GigsCategory

    var body: some View {
        Text(category.label.uppercased())
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(category.color)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .background(category.color.opacity(0.12))
            .clipShape(Capsule())
    }
}

/// Amber "URGENT" chip rendered next to the category badge when the gig
/// carries `is_urgent` (work item A).
private struct UrgentChip: View {
    var body: some View {
        Text("URGENT")
            .font(.system(size: 9, weight: .bold))
            .kerning(0.5)
            .foregroundStyle(Theme.Color.warning)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .background(Theme.Color.warningBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.pill, style: .continuous))
            .accessibilityLabel("Urgent")
            .accessibilityIdentifier("gigRow.urgent")
    }
}

private struct BidPill: View {
    let count: Int
    let noun: String

    var body: some View {
        HStack(spacing: Spacing.s1) {
            Icon(.gavel, size: 9, strokeWidth: 2.5, color: Theme.Color.warning)
            Text("\(count) \(noun)\(count == 1 ? "" : "s")")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(Theme.Color.warning)
        }
        .padding(.horizontal, Spacing.s2)
        .padding(.vertical, 2)
        .background(Theme.Color.warningBg)
        .clipShape(Capsule())
    }
}

/// Zero-bid affordance — design spec calls for a "Be the first" pill in
/// place of the amber bid pill when the gig has no bids yet.
private struct BeTheFirstPill: View {
    var body: some View {
        Text("Be the first")
            .font(.system(size: 10, weight: .bold))
            .foregroundStyle(Theme.Color.primary700)
            .padding(.horizontal, Spacing.s2)
            .padding(.vertical, 2)
            .background(Theme.Color.primary50)
            .clipShape(Capsule())
    }
}

#Preview {
    GigsFeedView()
}
