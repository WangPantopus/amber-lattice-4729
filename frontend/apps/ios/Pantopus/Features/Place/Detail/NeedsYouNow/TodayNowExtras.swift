//
//  TodayNowExtras.swift
//  Pantopus
//
//  What the simpler Today does (`taken_care_of`, founder 2026-12-24): where each row and button leads, the pages it opens
//  over itself, and when its list is read. Everything opens over Today or comes back to it.
//

import SwiftUI

/// A page the simpler Today opens over itself.
enum TodayNowPage: Hashable {
    /// Everything that needs the person.
    case needsYou
    /// "Taken care of", with one thing on it open already.
    case takenCareOf(String?)
    /// A household task, as "Coming up at home" opens one.
    case task(NeedsYouThing.TaskRef)
    /// "Your week".
    case week
    /// "Home while you're away"; which one, for somebody with two trips.
    case away(id: String?)

    /// `pantopus://week`: the page opens here, over Today or over the list, so Back comes back to it.
    @MainActor
    init?(link: String) {
        if case let .away(id)? = PageOver(link: link) {
            self = .away(id: id)
            return
        }
        guard YourWeekFlags.shared.isOn, link == "pantopus://week" || link == "/app/today/week" else { return nil }
        self = .week
    }
}

@MainActor
struct TodayNowExtras {
    let model: NeedsYouNowModel
    @Binding var page: TodayNowPage?
    /// The home Today shows, whose pickup days it can show.
    let homeId: String?
    let tabs: RootTabModel
    /// Where a plan, a table or an order opens over this page.
    let pages: PagesOver
    /// The pickup days are on Today itself: a page over it makes way.
    let onShowToday: () -> Void

    init(
        model: NeedsYouNowModel,
        page: Binding<TodayNowPage?>,
        homeId: String?,
        tabs: RootTabModel,
        pages: PagesOver,
        onShowToday: @escaping () -> Void = {}
    ) {
        self.model = model
        _page = page
        self.homeId = homeId
        self.tabs = tabs
        self.pages = pages
        self.onShowToday = onShowToday
    }

    /// A task opens over Today; everything else through its link, and Back comes back here.
    func open(_ thing: NeedsYouThing) {
        guard !model.hasJustChanged else { return }
        thing.wantItsBooking()
        if let task = thing.task {
            page = .task(task)
        } else if let link = thing.link, !link.isEmpty {
            openLink(link)
        } else if let first = thing.acts.first {
            // Nothing to open (tomorrow's pickup): its own button.
            act(thing, first)
        }
    }

    /// A page over Today, from a line or a row under what needs the person.
    func show(_ next: TodayNowPage) {
        guard !model.hasJustChanged else { return }
        page = next
    }

    /// Nothing for half a second after the list moved: the second of two quick taps was meant for what was there before.
    func act(_ thing: NeedsYouThing, _ act: NeedsYouAct) {
        guard !model.hasJustChanged else { return }
        switch act.kind {
        case let .open(link):
            thing.wantItsBooking()
            if let task = thing.task, link == thing.link { page = .task(task) } else { openLink(link) }
        case let .markDone(task):
            model.markDone(thing, task)
        case let .stillComing(planId, coming):
            answerStillComing(thing, act, planId: planId, coming: coming)
        case .showPickupDays:
            // "Coming up at home" scrolls into view with the next pickup lit, as after setting the days.
            page = nil
            onShowToday()
            tabs.todayPickupLitHomeId = homeId
        case let .tell(ask):
            model.telling = ask
        case .table, .tableKeep, .tableElsewhere:
            actOnTable(thing, act)
        case let .weekNotNow(weekId):
            Task { await model.leaveWeek(thing, act, weekId: weekId) }
        case let .newTime(bookingId, startAt, accept):
            let answer = BookingNewTimeAnswer(bookingId: bookingId, startAt: startAt, accept: accept)
            Task { await model.answerNewTime(thing, act, answer) }
        }
    }

    private func answerStillComing(_ thing: NeedsYouThing, _ act: NeedsYouAct, planId: String, coming: Bool) {
        if coming {
            Task { await model.answerStillComing(thing, act, planId: planId, coming: true) }
        } else {
            // It takes the person out of the plan, so it is asked first, as on the plan's own page.
            model.leaving = NeedsYouNowModel.Leaving(thing: thing, act: act, planId: planId)
        }
    }

    /// A café's table: take it, let it go, keep it, or ask another café.
    private func actOnTable(_ thing: NeedsYouThing, _ act: NeedsYouAct) {
        switch act.kind {
        case let .table(.letGo, requestId, _):
            // It can't be taken back, so it is asked once.
            model.lettingGo = NeedsYouNowModel.LettingGo(thing: thing, act: act, requestId: requestId)
        case let .table(move, requestId, change):
            Task { await model.answerTable(thing, act, move, requestId: requestId, change: change) }
        case let .tableKeep(requestId, change):
            Task { await model.keepTable(thing, act, requestId: requestId, change: change) }
        case let .tableElsewhere(at, people, planId):
            WantedTable.remember(at: at, people: people, planId: planId)
            tabs.openOrderBookShop()
        default: break
        }
    }

    private func openLink(_ link: String) {
        if let own = TodayNowPage(link: link) { page = own } else { PagesOver.open(link, over: pages, tabs: tabs) }
    }
}

/// What needs the person, and under it what Pantopus is taking care of.
struct TodayNowSection: View {
    let now: TodayNowExtras
    var saysAllSet = true
    @Environment(\.placeColumnsSplit) private var twoColumns
    @Environment(\.todayScreenSpace) private var screenSpace
    @State private var care = TakenCareOfViewModel()

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            // Whose times they are, beside the times.
            if let clock = now.model.answer?.homeClock { TodayHomeClock(clock: clock) }
            NeedsYouNowCard(model: now.model, saysAllSet: saysAllSet, onOpen: now.open, onAct: now.act) { now.show(.needsYou) }
            if let away = now.model.away { TodayAtHome(words: away) { now.show(away.link.flatMap(TodayNowPage.init) ?? .away(id: nil)) } }
            if let answer = now.model.answer, let words = answer.takingCare {
                if twoColumns, answer.takingCareCount > 0, screenSpace?.height ?? 0 >= TakingCareList.minimumHeight {
                    TakingCareList(words: words, readAt: now.model.readAt, isPaused: answer.isPaused, viewModel: care) { row in
                        now.show(.takenCareOf(row))
                    }
                    .modifier(TakenCareQuestions(viewModel: care, showsToast: false))
                    .onChange(of: care.toast) { _, toast in
                        guard let toast else { return }
                        now.model.toast = toast
                        care.toast = nil
                    }
                    // The line, the menu's number and the rows say the same.
                    .onChange(of: care.isPaused) { _, _ in Task { await now.model.load(.changed) } }
                } else {
                    TakingCareLine(words: words, isPaused: answer.isPaused) { now.show(.takenCareOf(nil)) }
                        .padding(.top, Spacing.s2)
                }
            }
        }
    }
}

/// Keeps the simpler Today's list: read each time Today shows and whenever something changes, and a task marked done is
/// told to the server when the person leaves. Nothing of it runs while the switch is off.
struct TodayNowUpdates: ViewModifier {
    let model: NeedsYouNowModel
    @Binding var page: TodayNowPage?
    let pages: PagesOver
    let account: String?
    let homeId: String?
    /// Today knows which place it shows.
    let isKnown: Bool
    @Environment(RootTabModel.self) private var tabs
    @Environment(\.scenePhase) private var scenePhase

    private var isOn: Bool {
        TakenCareOfFlags.shared.isOn
    }

    /// Read again when Today shows, for another account or home, and when the switch goes on.
    private var showing: String {
        "\(tabs.selected == .today)|\(isOn)|\(YourWeekFlags.shared.isOn)|\(account ?? "")|\(isKnown)|\(homeId ?? "")"
            + "|\(GigScopeFlags.shared.isOn)|\(DealAgentFlags.shared.isOn)"
    }

    func body(content: Content) -> some View {
        content
            .task(id: showing) {
                model.signedIn(account: account)
                model.homeId = homeId
                guard isOn, isKnown, tabs.selected == .today else { return }
                await model.load(.shown)
            }
            // A notice, a change on another screen or device: an order, a bill, a booking, a letter, a task, a plan.
            .refreshesOnStoreChange {
                guard isOn, tabs.selected == .today else { return }
                await model.load(.changed)
            }
            .onReceive(NotificationCenter.default.publisher(for: .moneyCardsChanged)) { _ in
                guard isOn, tabs.selected == .today else { return }
                Task { await model.load(.changed) }
            }
            // Back from a page over Today, where anything may have been done.
            .onChange(of: page) { before, after in
                model.settle()
                guard isOn, before != nil, after == nil else { return }
                // Jobs may have been added to the house, or taken off again.
                if before == .week { model.homeChanged() }
                Task { await model.load(.shown) }
            }
            .modifier(OpensTodayPages(page: $page, pages: pages, account: account, isKnown: isKnown))
            .onChange(of: tabs.selected) { _, tab in
                if tab != .today { model.settle() }
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { model.lookAtClock() }
                switch phase {
                case .background: model.settle()
                // Coming back; not the app's first moment, when the list is being read already.
                case .active where isOn && isKnown && tabs.selected == .today && !model.isRecent:
                    Task { await model.load(.shown) }
                default: break
                }
            }
            .onDisappear { model.settle() }
            .onChange(of: isOn) { _, on in
                if !on { page = nil }
            }
            .needsYouToasts(model, isOnTop: page == nil && !pages.isOpen)
            .navigationDestination(item: $page) { page in
                TodayNowDestination(page: page, model: model, homeId: homeId) { self.page = nil }
                    .pushedPage(TodayNowOpened(page: page, homeId: homeId))
            }
            .opens(pages) {
                model.settle()
                if isOn { Task { await model.load(.shown) } }
            }
    }
}

/// A link to one of the pages over Today, also one that came before Today knew its home or the switch.
private struct OpensTodayPages: ViewModifier {
    @Binding var page: TodayNowPage?
    let pages: PagesOver
    let account: String?
    let isKnown: Bool
    @Environment(RootTabModel.self) private var tabs

    private var opensWeek: Bool {
        tabs.todayOpensWeek && isKnown && tabs.selected == .today
    }

    private func openWeek() async {
        guard opensWeek else { return }
        let isSure = await YourWeekFlags.shared.isSureOn(for: account)
        guard !Task.isCancelled else { return }
        if isSure { await open(.week) }
        tabs.todayOpensWeek = false
    }

    /// Another page over Today makes way first: one can't become the other while it shows.
    private func open(_ next: TodayNowPage) async {
        if pages.isOpen || (page != nil && page != next) {
            page = nil
            pages.close()
            try? await Task.sleep(for: .milliseconds(650))
        }
        page = next
    }

    private var opensAway: Bool {
        tabs.todayOpensAway && isKnown && tabs.selected == .today
    }

    /// The page itself asks the server whether there is one for this person.
    private func openAway() async {
        guard opensAway else { return }
        await TakenCareOfFlags.shared.askedOnce()
        guard !Task.isCancelled else { return }
        if TakenCareOfFlags.shared.isOn { await open(.away(id: tabs.todayAwayTrip)) }
        tabs.todayOpensAway = false
    }

    func body(content: Content) -> some View {
        content
            // Not `task(id:)`: covered by another page of its own, Today starts none.
            .onChange(of: opensWeek, initial: true) { _, opens in if opens { Task { await openWeek() } } }
            .onChange(of: opensAway, initial: true) { _, opens in if opens { Task { await openAway() } } }
    }
}

/// What a page over Today is made from (`pushedPage`).
private struct TodayNowOpened: Hashable {
    let page: TodayNowPage
    let homeId: String?
}

/// The page itself, on Today's stack.
private struct TodayNowDestination: View {
    let page: TodayNowPage
    let model: NeedsYouNowModel
    let homeId: String?
    let onBack: () -> Void
    @Environment(RootTabModel.self) private var tabs
    /// A page opened from "Needs you" lies over it, so Back goes back to the list.
    @State private var over: TodayNowPage?
    @State private var pages = PagesOver()

    var body: some View {
        switch page {
        case .needsYou:
            let now = TodayNowExtras(model: model, page: $over, homeId: homeId, tabs: tabs, pages: pages, onShowToday: onBack)
            NeedsYouPage(model: model, isOnTop: over == nil && !pages.isOpen, onBack: onBack, onOpen: now.open, onAct: now.act)
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(item: $over) { page in
                    Group {
                        if case let .task(task) = page { TodayTaskPage(homeId: task.homeId, taskId: task.taskId) }
                        if case .week = page { YourWeekPage(homeId: homeId) { over = nil } }
                        if case let .away(id) = page { HomeAwayPage(tripId: id) { over = nil } }
                    }
                    .pushedPage(TodayNowOpened(page: page, homeId: homeId))
                }
                .onChange(of: over) { before, after in
                    model.settle()
                    if before == .week, after == nil { model.homeChanged() }
                    if before != nil, after == nil { Task { await model.load(.shown) } }
                }
                .onDisappear { model.settle() }
                .opens(pages) {
                    model.settle()
                    Task { await model.load(.shown) }
                }
        case let .takenCareOf(row):
            TakenCareOfView(opens: row, onBack: onBack)
                .readableColumn()
                .toolbar(.hidden, for: .navigationBar)
        case let .task(task):
            TodayTaskPage(homeId: task.homeId, taskId: task.taskId)
        case .week:
            YourWeekPage(homeId: homeId, onBack: onBack)
        case let .away(id):
            HomeAwayPage(tripId: id, onBack: onBack)
        }
    }
}
