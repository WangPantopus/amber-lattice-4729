//
//  TakenCareOfView.swift
//  Pantopus
//
//  "Taken care of" (founder, 2026-12-24): the one page of what Pantopus does for the person, grown from "What Pantopus
//  does for you" while `taken_care_of` is on. Coming up, Done today with "Earlier", Off, then What Pantopus remembers;
//  Pause all at the top. A row opens the page about that thing. On a big screen that page stands beside the list
//  (`ListBesideDetail`): each on its own side of the open Duo's fold, and folding or turning keeps it.
//
//  Reached from Today, the side menu, Settings, and `pantopus://settings/rules`.
//

import SwiftUI

/// "What Pantopus does for you", as the switch has it: the page "Taken care of", or the list of rules from before it.
struct AssistantRulesScreen: View {
    let onBack: @MainActor () -> Void

    var body: some View {
        if TakenCareOfFlags.shared.isOn {
            TakenCareOfView(onBack: onBack)
        } else {
            AssistantRulesView(onBack: onBack)
        }
    }
}

struct TakenCareOfView: View {
    /// What opens beside the list, or over it on a phone.
    enum Page: Hashable {
        case thing(String)
        /// A table's own page, by its request.
        case table(String)
        /// A search of the home they joined, by its id.
        case homeSearch(String)
        case earlier
    }

    @State private var viewModel: TakenCareOfViewModel
    /// Beside the list.
    @State private var beside: Page?
    /// Opened by itself, so the side isn't empty: a narrower screen goes back to the list.
    @State private var openedItself = false
    /// Goes up when the thing beside the list is gone: the next one takes its place.
    @State private var gone = 0
    /// Over the list, on an iPhone. An iPad and a Duo, folded or open, keep it in the list's own place for it: unfolded, it
    /// stands beside the list by itself.
    @State private var over: Page?
    @State private var memory: OpenedPage?
    /// "Find work for me", or "Find it for me".
    @State private var work: TakenCareBeginning?
    /// A deal's terms, read once more before it starts again.
    @State private var reviewing: DealReviewModel?
    /// "Repeat this", after something that went well.
    @State private var repeating: RepeatSheet?
    @State private var askTopic: AIAskTopic?
    /// A plan or a table opened from here, over this page.
    @State private var pages = PagesOver()
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    private let opens: String?
    private let onBack: @MainActor () -> Void
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var typeSize

    init(
        viewModel: TakenCareOfViewModel = TakenCareOfViewModel(),
        opens: String? = nil,
        onBack: @escaping @MainActor () -> Void
    ) {
        _viewModel = State(initialValue: viewModel)
        self.opens = opens
        self.onBack = onBack
    }

    var body: some View {
        ListBesideDetail(
            opened: Binding(get: { openPage }, set: { open($0) }),
            hasRows: hasRows,
            isNew: !hasRows,
            onItemChanged: { Task { await viewModel.load() } },
            list: { isBeside in
                VStack(spacing: Spacing.s0) {
                    bar
                    content(isBeside: isBeside)
                }
            },
            detail: { page in screen(page) { open(nil) } },
            placeholder: { TakenCareOverview(page: viewModel.page) }
        )
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await viewModel.load() }
        .refreshesOnStoreChange { await viewModel.load() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await viewModel.load() } }
        }
        .modifier(TakenCareQuestions(viewModel: viewModel))
        .tellsGroup(Binding(get: { over == nil ? viewModel.telling : nil }, set: { viewModel.telling = $0 })) {
            Task { await viewModel.load() }
        }
        .navigationDestination(item: $over) { page in
            screen(page) { over = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .opensPagesOver { Task { await viewModel.load() } }
                .pushedPage(page)
        }
        .modifier(TakenCareDealPages(viewModel: viewModel, work: $work, reviewing: $reviewing) { row in
            // Its own page changes it.
            show(.thing(row), isBeside: false)
        })
        .navigationDestination(item: $memory) { _ in
            AssistantMemoryView { memory = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .pushedPage("memory")
        }
        .askPantopus($askTopic)
        .repeats($repeating) { id in
            Task {
                await viewModel.load()
                if let row = viewModel.row("deal:\(id)") { show(page(of: row), isBeside: false) }
            }
        }
        .opens(pages) { Task { await viewModel.load() } }
        .onChange(of: gonePage) { _, id in
            guard let id else { return }
            // Deleted, here or on another device: back to the list, which says so where it wasn't done here.
            open(nil)
            viewModel.closedGone(id)
            gone += 1
        }
        .onChange(of: over) { before, after in
            // A table may have been answered on its page.
            if case .table? = before, after == nil { Task { await viewModel.load() } }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("takenCare.screen")
    }

    // MARK: What is open

    /// The page beside the list, while what it is about is still there.
    private var openPage: Page? {
        if case let .thing(id)? = beside, viewModel.row(id) == nil { return nil }
        return beside
    }

    /// The thing whose page is open beside the list, which doesn't have it any more. One that opened by itself makes way
    /// unseen, and one over the list closes by itself.
    private var gonePage: String? {
        guard viewModel.page != nil, over == nil, !openedItself, case let .thing(id)? = beside, viewModel.row(id) == nil else { return nil }
        return id
    }

    private func page(of row: AITakenCareRowDTO) -> Page {
        row.tableId.map(Page.table) ?? row.homeSearchId.map(Page.homeSearch) ?? .thing(row.id)
    }

    private func open(_ page: Page?) {
        beside = page
        openedItself = false
    }

    private var hasRows: Bool {
        guard let page = viewModel.page else { return false }
        return !page.comingUp.isEmpty || !page.off.isEmpty || !page.doneToday.isEmpty || page.hasEarlier
    }

    @ViewBuilder
    private func screen(_ page: Page, onBack: @escaping @MainActor () -> Void) -> some View {
        switch page {
        case let .thing(id):
            if let row = viewModel.row(id), let dealId = row.dealId {
                DealPageView(id: dealId, known: "\(row.state ?? "") \(row.revision ?? 0)", onBack: onBack) {
                    Task { await viewModel.load() }
                }
            } else {
                TakenCareThingView(viewModel: viewModel, id: id, onBack: onBack)
            }
        case let .table(id): TablePage(id: id, onBack: onBack).id(id)
        case let .homeSearch(id): HomeSearchPage(id: id, onBack: onBack) { Task { await viewModel.load() } }.id(id)
        case .earlier: TakenCareEarlierView(viewModel: viewModel, onBack: onBack)
        }
    }

    // MARK: The list

    private var bar: TakenCareTopBar {
        TakenCareTopBar(
            title: TakenCareSentences.title,
            onBack: onBack,
            button: viewModel.canTurn ? turnButton : nil,
            titleScrolls: true
        )
    }

    private var turnButton: TakenCareTopBar.Button {
        let paused = viewModel.isPaused
        return TakenCareTopBar.Button(
            title: viewModel.isTurning
                ? (paused ? TakenCareSentences.resuming : TakenCareSentences.pausing)
                : (paused ? TakenCareSentences.resume : TakenCareSentences.pauseAll),
            icon: paused ? .play : .pause,
            isEnabled: !viewModel.isTurning && NetworkMonitor.shared.isOnline,
            identifier: paused ? "takenCare.resume" : "takenCare.pauseAll"
        ) {
            guard !viewModel.hasJustClosed else { return }
            if paused { Task { await viewModel.turn(paused: false) } } else { viewModel.askToPause() }
        }
    }

    private func content(isBeside: Bool) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                bar.scrolling
                if let page = viewModel.page {
                    if page.empty, page.learning == nil { empty } else { sections(page, isBeside: isBeside) }
                    if page.empty, page.learning == nil, page.deals { findWork }
                    if let row = page.awayRow { away(row) }
                } else if viewModel.couldNotRead {
                    EmptyState(
                        icon: .cloudOff,
                        headline: TakenCareSentences.unreadTitle,
                        subcopy: TakenCareSentences.unreadLine,
                        cta: EmptyState.CTA(title: TakenCareSentences.tryAgain) { await viewModel.load() }
                    )
                    .padding(.top, Spacing.s16)
                    .frame(maxWidth: .infinity)
                    .accessibilityIdentifier("takenCare.unread")
                } else {
                    TakenCareSkeleton()
                }
            }
            .padding(.horizontal, Spacing.s4)
            .padding(.bottom, Spacing.s10)
        }
        .refreshable { await viewModel.load() }
        .onChange(of: isBeside, initial: true) { _, isBeside in fillSide(isBeside) }
        .onChange(of: viewModel.page) { _, _ in fillSide(isBeside) }
        .onChange(of: gone) { _, _ in fillSide(isBeside) }
    }

    private var findWork: some View {
        TakenCareFindWork { if !viewModel.hasJustClosed { work = $0 } }
    }

    /// The first thing opens beside the list by itself; the one a row on Today was about, on any screen.
    private func fillSide(_ isBeside: Bool) {
        guard let page = viewModel.page else { return }
        if !isBeside {
            if openedItself { open(nil) }
        } else if openPage == nil, let asked = opens.flatMap({ viewModel.row($0) }) {
            open(self.page(of: asked))
        } else if openPage == nil, !page.deals, let first = page.comingUp.first ?? page.off.first {
            beside = self.page(of: first)
            openedItself = true
        }
    }

    private var empty: some View {
        EmptyState(
            icon: .sparkles,
            headline: TakenCareSentences.emptyTitle,
            subcopy: TakenCareSentences.emptyLine,
            cta: EmptyState.CTA(title: TakenCareSentences.ask) { askTopic = .today(homeId: nil) },
            tint: Theme.Color.magicBg,
            accent: Theme.Color.magicInk
        )
        .padding(.top, Spacing.s16)
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("takenCare.empty")
    }

    @ViewBuilder
    private func sections(_ page: AITakenCareOfResponse, isBeside: Bool) -> some View {
        if let paused = page.paused { TakenCarePausedNote(words: paused.line) }
        if !page.comingUp.isEmpty {
            TakenCareHeading(title: TakenCareSentences.comingUp)
            rows(page.comingUp, isBeside: isBeside)
        }
        learning(page, .suggestion, isBeside: isBeside)
        if page.hasDone {
            done(page, isBeside: isBeside)
        }
        if !page.off.isEmpty {
            TakenCareHeading(title: TakenCareSentences.off)
            rows(page.off, isBeside: isBeside, isOff: true)
        }
        if page.deals { findWork.padding(.top, page.off.isEmpty ? 0 : Spacing.s4) }
        TakenCareLast(
            recap: page.recap,
            onRecap: { link in if !viewModel.hasJustClosed { PagesOver.open(link, over: pages, tabs: tabs) } },
            onMemory: { if !viewModel.hasJustClosed { memory = OpenedPage() } }
        )
    }

    private func rows(_ rows: [AITakenCareRowDTO], isBeside: Bool, isOff: Bool = false) -> some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(rows) { row in
                if row.id != rows.first?.id { TakenCareDivider() }
                // A deal's own page, open beside it, has the same button.
                let isBesideIt = isBeside && row.dealId != nil && openPage == page(of: row)
                let onRow = isBesideIt ? nil : isOff ? row.ownButton : row.settledButton
                TakenCareRow(
                    look: isOff ? (isOver(row) ? .over : .off) : .of(row),
                    // What it really did, as the server says it; without that, what happens next.
                    title: row.progress?.headline ?? row.title,
                    line: [row.progress.map { $0.facts.isEmpty ? row.line : $0.line } ?? row.line, row.homeLine]
                        .compactMap(\.self).joined(separator: " \u{00B7} ").dotsStay,
                    isOpen: isBeside && openPage == page(of: row),
                    button: onRow.map { control in
                        TakenCareRow.RowButton(
                            title: control.label,
                            isBusy: viewModel.isBusy(control),
                            isEnabled: NetworkMonitor.shared.isOnline
                        ) { press(control) }
                    },
                    isMuted: row.state == "paused",
                    mark: row.badge,
                    identifier: "takenCare.row.\(row.kind)"
                ) { show(page(of: row), isBeside: isBeside) }
            }
        }
    }

    /// A row's own button: one that only opens something ("Open notification settings") opens it, and a deal's terms are read
    /// once more before it starts again.
    private func press(_ control: AITakenCareRowDTO.Control) {
        if [.repeatResume, .repeatAgain].contains(control.known), let id = control.targetId {
            if !viewModel.hasJustClosed { readAgain(id) }
        } else if [.open, .dealTalk].contains(control.known), let link = control.link {
            PagesOver.open(link, over: pages, tabs: tabs)
        } else if control.known == .dealResume, let id = control.targetId {
            if !viewModel.hasJustClosed { reviewing = DealReviewModel(dealId: id) }
        } else {
            viewModel.tap(control)
        }
    }

    private func show(_ page: Page, isBeside: Bool) {
        guard !viewModel.hasJustClosed else { return }
        if isBeside || WideLayout.mayBeBigScreen { open(page) } else { over = page }
    }

    @ViewBuilder
    private func done(_ page: AITakenCareOfResponse, isBeside: Bool) -> some View {
        let words = page.deals ? TakenCareSentences.viewEarlier : TakenCareSentences.earlier
        let earlier = TakenCareHeading.Action(title: words, identifier: "takenCare.earlier") {
            show(.earlier, isBeside: isBeside)
        }
        TakenCareHeading(title: TakenCareSentences.doneToday, action: page.hasEarlier ? earlier : nil)
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if let words = page.doneProblem ?? (page.doneToday.isEmpty ? TakenCareSentences.nothingToday : nil) {
                Text(words)
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.vertical, 14)
            } else {
                ForEach(page.doneToday) { receipt in
                    if receipt.id != page.doneToday.first?.id { TakenCareDivider() }
                    TakenCareReceiptRow(receipt: receipt)
                }
            }
        }
        learning(page, .done, isBeside: isBeside)
        if page.hasEarlier, typeSize.isAccessibilitySize {
            TakenCareWideButton(title: TakenCareSentences.earlier, identifier: "takenCare.earlier", action: earlier.run)
                .padding(.top, Spacing.s3)
        }
    }
}

private extension TakenCareOfView {
    /// "Going away?", last on the page. The words are always the same, so they tell nobody anything.
    func away(_ row: AITakenCareOfResponse.AwayRow) -> some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            TakenCareRow(look: .of("away_ready"), title: row.title, line: row.line, identifier: "takenCare.away") {
                if !viewModel.hasJustClosed { PagesOver.open(row.link, over: pages, tabs: tabs) }
            }
        }
        .padding(.top, Spacing.s5)
    }

    /// The sheet of something that repeats, with what is saved. When that can't be read, its page says so.
    func readAgain(_ id: String) {
        Task {
            if let sheet = await RepeatSheet.saved(id: id) {
                repeating = sheet
            } else if let row = viewModel.row("deal:\(id)") {
                show(page(of: row), isBeside: false)
            }
        }
    }

    /// A deal that can't be started again.
    func isOver(_ row: AITakenCareRowDTO) -> Bool {
        row.dealId != nil && !row.buttons.contains { $0.known == .dealResume || $0.known == .repeatResume }
    }

    func learning(_ page: AITakenCareOfResponse, _ part: LearningInCare.Part, isBeside: Bool) -> some View {
        LearningInCare(
            block: page.learning,
            part: part,
            onSaid: { viewModel.toast = ToastMessage(text: $0, kind: .success) },
            onRead: { Task { await viewModel.load() } },
            onOpen: { follow($0, isBeside: isBeside) },
            onRepeat: { repeating = RepeatSheet(again: $0) }
        )
    }

    /// A deal that has a row here opens as that row does; everything else where its link leads.
    func follow(_ link: String, isBeside: Bool) {
        guard !viewModel.hasJustClosed else { return }
        let row = link.contains("://deals/") ? link.split(separator: "/").last.flatMap { viewModel.row("deal:\($0)") } : nil
        if let row { show(page(of: row), isBeside: isBeside) } else { PagesOver.open(link, over: pages, tabs: tabs) }
    }
}

/// Last on the page: a look back in the month after, and what Pantopus remembers. Both are quiet.
private struct TakenCareLast: View {
    let recap: DealRecapRow?
    let onRecap: (String) -> Void
    let onMemory: () -> Void

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            if let recap {
                TakenCareRow(
                    look: NeedsYouLook(.calendar, Theme.Color.appTextSecondary, Color.clear),
                    title: recap.title,
                    identifier: "takenCare.recap"
                ) { onRecap(recap.link) }
                TakenCareDivider()
            }
            TakenCareRow(
                look: NeedsYouLook(.bookmark, Theme.Color.appTextSecondary, Color.clear),
                title: TakenCareSentences.remembers,
                identifier: "takenCare.memory",
                onOpen: onMemory
            )
        }
        .padding(.top, Spacing.s5)
    }
}

/// Pause all's question, a button's own question, "This is on, but…", and what came of it.
struct TakenCareQuestions: ViewModifier {
    @Bindable var viewModel: TakenCareOfViewModel
    /// Off where the screen around it has a place for what came of it (Today).
    var showsToast = true

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .bottom) {
                if showsToast, viewModel.unsure != nil {
                    ToastView(
                        message: ToastMessage(text: TakenCareSentences.unsure, kind: .neutral),
                        action: ToastAction(title: TakenCareSentences.checkAgain, accessibilityIdentifier: "takenCare.checkAgain") {
                            Task { await viewModel.checkAgain() }
                        }
                    )
                    .padding(.bottom, Spacing.s6)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .accessibilityIdentifier("takenCare.unsure")
                } else if showsToast, let toast = viewModel.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s6)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .accessibilityIdentifier("takenCare.toast")
                        .dismissToast(after: toast) { viewModel.toast = nil }
                }
            }
            .animation(.easeInOut(duration: 0.2), value: viewModel.toast)
            .animation(.easeInOut(duration: 0.2), value: viewModel.unsure)
            .sheet(isPresented: $viewModel.showsPause) {
                PauseAllSheet(viewModel: viewModel) { viewModel.showsPause = false }
            }
            .alert(TakenCareSentences.pauseTitle, isPresented: $viewModel.asksToPause) {
                Button(TakenCareSentences.pauseAll) { Task { await viewModel.turn(paused: true) } }
                Button(TakenCareSentences.notNow, role: .cancel) {}
            } message: {
                Text(TakenCareSentences.pauseBody)
            }
            .alert(TakenCareSentences.pausedTitle, isPresented: $viewModel.asksToResume) {
                Button(TakenCareSentences.resumeAll) { Task { await viewModel.turn(paused: false) } }
                Button(TakenCareSentences.notNow, role: .cancel) {}
            } message: {
                Text(TakenCareSentences.pausedBody)
            }
            .alert(
                viewModel.asking?.words.title ?? "",
                isPresented: Binding(get: { viewModel.asking != nil }, set: { if !$0 { viewModel.asking = nil } }),
                presenting: viewModel.asking
            ) { asking in
                Button(asking.words.yes, role: asking.control.style == "destructive" ? .destructive : nil) {
                    guard !TableMoves.isTooSoon(after: asking.askedAt) else { return }
                    Task { await viewModel.run(asking.control, as: asking.move) }
                }
                Button(asking.words.no, role: .cancel) {}
            } message: { asking in
                if !asking.words.body.isEmpty { Text(asking.words.body) }
            }
    }
}
