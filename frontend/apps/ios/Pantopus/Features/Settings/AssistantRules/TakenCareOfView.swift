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
        case earlier
    }

    @State private var viewModel: TakenCareOfViewModel
    /// Beside the list.
    @State private var beside: Page?
    /// Opened by itself, so the side isn't empty: a narrower screen goes back to the list.
    @State private var openedItself = false
    /// Over the list, on an iPhone. An iPad and a Duo, folded or open, keep it in the list's own place for it: unfolded, it
    /// stands beside the list by itself.
    @State private var over: Page?
    @State private var memory: OpenedPage?
    /// "Find work for me".
    @State private var work: OpenedPage?
    /// A deal's terms, read once more before it starts again.
    @State private var reviewing: DealReviewModel?
    @State private var askTopic: AIAskTopic?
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
            placeholder: { overview }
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
        }
        .navigationDestination(item: $work) { _ in
            FindWorkScreen { work = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
        }
        .onChange(of: work) { before, after in if before != nil, after == nil { Task { await viewModel.load() } } }
        .sheet(item: $reviewing) { model in
            DealReviewSheet(
                model: model,
                onStarted: {
                    reviewing = nil
                    Task { await viewModel.load() }
                },
                onChange: {
                    reviewing = nil
                    // Its own page changes it.
                    if let row = viewModel.row(dealId: model.dealId) { show(.thing(row.id), isBeside: false) }
                },
                onClose: { reviewing = nil }
            )
        }
        .navigationDestination(item: $memory) { _ in
            AssistantMemoryView { memory = nil }
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
        }
        .askPantopus($askTopic)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("takenCare.screen")
    }

    // MARK: What is open

    /// The page beside the list, while what it is about is still there.
    private var openPage: Page? {
        if case let .thing(id)? = beside, viewModel.row(id) == nil { return nil }
        return beside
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
            if let dealId = viewModel.row(id)?.dealId {
                DealPageView(id: dealId, onBack: onBack) { Task { await viewModel.load() } }
            } else {
                TakenCareThingView(viewModel: viewModel, id: id, onBack: onBack)
            }
        case .earlier: TakenCareEarlierView(viewModel: viewModel, onBack: onBack)
        }
    }

    // MARK: The list

    private var bar: some View {
        TakenCareTopBar(title: TakenCareSentences.title, onBack: onBack, button: viewModel.canTurn ? turnButton : nil)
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
            if paused {
                Task { await viewModel.turn(paused: false) }
            } else {
                viewModel.askToPause()
            }
        }
    }

    private func content(isBeside: Bool) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spacing.s0) {
                if let page = viewModel.page {
                    if page.empty { empty } else { sections(page, isBeside: isBeside) }
                    if page.empty, page.deals { findWork }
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
    }

    /// Beside the list before anything is chosen: how much there is. A deal's terms are private, so none opens by itself.
    @ViewBuilder private var overview: some View {
        if let page = viewModel.page, page.deals {
            BesideListNote(
                icon: .sparkles,
                title: TakenCareSentences.title,
                line: TakenCareSentences.pick,
                counts: [
                    BesideListNote.Count(label: TakenCareSentences.comingUp, value: page.comingUp.count),
                    BesideListNote.Count(label: TakenCareSentences.doneToday, value: page.doneToday.count),
                    BesideListNote.Count(label: TakenCareSentences.off, value: page.off.count)
                ],
                identifier: "takenCare.overview"
            )
        } else {
            Color.clear
        }
    }

    private var findWork: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            TakenCareRow(look: .of("deal_work"), title: TakenCareSentences.findWork, identifier: "takenCare.findWork") {
                if !viewModel.hasJustClosed { work = OpenedPage() }
            }
        }
        .padding(.top, Spacing.s5)
    }

    /// The first thing opens beside the list by itself; the one a row on Today was about, on any screen.
    private func fillSide(_ isBeside: Bool) {
        guard let page = viewModel.page else { return }
        if !isBeside {
            if openedItself { open(nil) }
        } else if openPage == nil, let asked = opens.flatMap({ viewModel.row($0) }) {
            open(.thing(asked.id))
        } else if openPage == nil, !page.deals, let first = page.comingUp.first ?? page.off.first {
            beside = .thing(first.id)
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
        if page.hasEarlier || !page.doneToday.isEmpty || page.doneProblem != nil {
            done(page, isBeside: isBeside)
        }
        if !page.off.isEmpty {
            TakenCareHeading(title: TakenCareSentences.off)
            rows(page.off, isBeside: isBeside, isOff: true)
        }
        if page.deals { findWork }
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            TakenCareRow(
                look: NeedsYouLook(.bookmark, Theme.Color.appTextSecondary, Color.clear),
                title: TakenCareSentences.remembers,
                identifier: "takenCare.memory"
            ) { if !viewModel.hasJustClosed { memory = OpenedPage() } }
        }
        .padding(.top, Spacing.s5)
    }

    /// "Going away?", last on the page. The words are always the same, so they tell nobody anything.
    private func away(_ row: AITakenCareOfResponse.AwayRow) -> some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            TakenCareRow(look: .of("away_ready"), title: row.title, line: row.line, identifier: "takenCare.away") {
                if !viewModel.hasJustClosed { DeepLinkRouter.shared.handle(path: row.link) }
            }
        }
        .padding(.top, Spacing.s5)
    }

    private func rows(_ rows: [AITakenCareRowDTO], isBeside: Bool, isOff: Bool = false) -> some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(rows) { row in
                if row.id != rows.first?.id { TakenCareDivider() }
                let onRow = isOff ? row.buttons.first { $0.onRow == true } : nil
                TakenCareRow(
                    look: isOff ? .off : .of(row.kind),
                    title: row.title,
                    line: row.line,
                    isOpen: isBeside && openPage == .thing(row.id),
                    button: onRow.map { control in
                        TakenCareRow.RowButton(
                            title: control.label,
                            isBusy: viewModel.isBusy(control),
                            isEnabled: NetworkMonitor.shared.isOnline
                        ) { tap(control) }
                    },
                    isMuted: row.state == "paused",
                    identifier: "takenCare.row.\(row.kind)"
                ) { show(.thing(row.id), isBeside: isBeside) }
            }
        }
    }

    private func tap(_ control: AITakenCareRowDTO.Control) {
        guard control.known == .dealResume, let id = control.targetId else { return viewModel.tap(control) }
        if !viewModel.hasJustClosed { reviewing = DealReviewModel(dealId: id) }
    }

    private func show(_ page: Page, isBeside: Bool) {
        guard !viewModel.hasJustClosed else { return }
        if isBeside || WideLayout.mayBeBigScreen { open(page) } else { over = page }
    }

    @ViewBuilder
    private func done(_ page: AITakenCareOfResponse, isBeside: Bool) -> some View {
        let earlier = TakenCareHeading.Action(title: TakenCareSentences.earlier, identifier: "takenCare.earlier") {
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
        if page.hasEarlier, typeSize.isAccessibilitySize {
            TakenCareWideButton(title: TakenCareSentences.earlier, identifier: "takenCare.earlier", action: earlier.run)
                .padding(.top, Spacing.s3)
        }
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
                if showsToast, let toast = viewModel.toast {
                    ToastView(message: toast)
                        .padding(.bottom, Spacing.s6)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .accessibilityIdentifier("takenCare.toast")
                        .dismissToast(after: toast) { viewModel.toast = nil }
                }
            }
            .animation(.easeInOut(duration: 0.2), value: viewModel.toast)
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
