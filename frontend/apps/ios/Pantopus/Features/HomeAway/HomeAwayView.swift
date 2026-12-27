//
//  HomeAwayView.swift
//  Pantopus
//
//  "Home while you're away" (contract 16, section 4; `08` "trip" and "away"): what falls in those days at home, by day, with
//  who has it; then their own plans, and what Pantopus goes on doing. Two columns where they fit: home on the left, the rest
//  on the right. A request is a sheet of its own with the exact words, beside the page on the open Duo and an iPad.
//

import SwiftUI

struct HomeAwayView: View {
    @State private var model: HomeAwayModel
    /// "Change the dates" where the page lies over them already.
    private let onDates: (() -> Void)?
    private let onBack: () -> Void
    @State private var task: NeedsYouThing.TaskRef?
    /// One of their own plans in those days, over this page.
    @State private var pages = PagesOver()
    @Environment(RootTabModel.self) private var tabs: RootTabModel?
    @Environment(\.scenePhase) private var scenePhase
    /// The other trip's page, where this one was opened from there.
    @Environment(\.pageBeneath) private var beneath

    init(model: HomeAwayModel = HomeAwayModel(), onDates: (() -> Void)? = nil, onBack: @escaping () -> Void) {
        _model = State(initialValue: model)
        self.onDates = onDates
        self.onBack = onBack
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            bar
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    bar.scrolling
                    if let words = ageLine { TodayAgeLine(words: words, isUpdating: model.isSlow) }
                    content
                }
                .wideColumnsMargins(Spacing.s4)
                .padding(.bottom, Spacing.s10)
            }
            .refreshable { await model.load() }
            .wideColumnsScreen()
        }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .overlay(alignment: .bottom) {
            if let toast = model.toast {
                ToastView(message: toast)
                    .padding(.bottom, Spacing.s6)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .accessibilityIdentifier("away.toast")
                    .dismissToast(after: toast) { model.toast = nil }
            }
        }
        .animation(.easeInOut(duration: 0.2), value: model.toast)
        .modifier(HomeAwaySheet(model: model, onOpen: open))
        .task { await model.load() }
        // An answer from someone at home comes with a notice.
        .refreshesOnStoreChange { await model.load() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { Task { await model.load() } } }
        .onChange(of: model.isOff, initial: true) { _, off in if off { onBack() } }
        .navigationDestination(item: $task) { TodayTaskPage(homeId: $0.homeId, taskId: $0.taskId).pushedPage($0) }
        .onChange(of: task) { _, task in if task == nil { Task { await model.load() } } }
        .toolbar(.hidden, for: .navigationBar)
        .opens(pages, from: .away(id: model.page?.id)) { Task { await model.load() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("away.screen")
    }

    private var bar: TakenCareTopBar {
        TakenCareTopBar(
            title: model.page?.title ?? HomeAwaySentences.atHome,
            subtitle: subtitle,
            onBack: onBack,
            titleScrolls: true
        )
    }

    /// "14 Alder Lane, Camas", then that only they can see this page.
    private var subtitle: String? {
        let words = [model.page?.home.map { $0.line ?? $0.name }, model.page?.line].compactMap(\.self)
        return words.isEmpty ? nil : words.joined(separator: "\n")
    }

    private var ageLine: String? {
        guard model.page != nil, let readAt = model.readAt else { return nil }
        if !NetworkMonitor.shared.isOnline { return NeedsYouSentences.offline(from: readAt) }
        return model.isSlow ? NeedsYouSentences.updating(from: readAt) : nil
    }

    @ViewBuilder private var content: some View {
        if let page = model.page {
            if page.state == "none" { noDates(page) } else { sections(page) }
        } else if model.couldNotRead {
            EmptyState(
                icon: .cloudOff,
                headline: HomeAwaySentences.unread,
                subcopy: HomeAwaySentences.unreadLine,
                cta: EmptyState.CTA(title: TakenCareSentences.tryAgain) { await model.load() }
            )
            .padding(.top, Spacing.s16)
            .frame(maxWidth: .infinity)
            .accessibilityIdentifier("away.error")
        } else {
            HomeAwaySkeleton()
        }
    }

    /// No dates given, or only something left to turn back on.
    private func noDates(_ page: HomeAwayDTO) -> some View {
        WideColumns {
            if let turnOn = page.turnOn { again(turnOn).placeColumn(.leading, order: 0) }
            notes(page).placeColumn(.leading, order: 1)
            if !links(page).isEmpty {
                VStack(spacing: Spacing.s3) {
                    ForEach(links(page), id: \.self) { action in
                        TakenCareWideButton(title: action.label, style: .filled, identifier: "away.dates") { open(action) }
                    }
                }
                .padding(.top, Spacing.s5)
                .placeColumn(.leading, order: 2)
            }
        }
    }

    private func sections(_ page: HomeAwayDTO) -> some View {
        WideColumns {
            if let turnOn = page.turnOn { again(turnOn).placeColumn(.leading, order: 0) }
            notes(page).placeColumn(.leading, order: 1)
            atHome(page).placeColumn(.leading, order: 2)
            if !page.plans.isEmpty { plans(page.plans).placeColumn(.trailing, order: 3) }
            if !page.goesOn.isEmpty { goesOn(page.goesOn).placeColumn(.trailing, order: 4) }
            if !page.others.isEmpty { others(page.others).placeColumn(.trailing, order: 6) }
            if !links(page).isEmpty {
                VStack(spacing: Spacing.s3) {
                    ForEach(links(page), id: \.self) { action in
                        TakenCareWideButton(title: action.label, identifier: "away.link") { open(action) }
                    }
                }
                .padding(.top, Spacing.s5)
                .placeColumn(.trailing, order: 5)
            }
        }
    }

    // MARK: The parts

    /// What couldn't be checked: above the rows, so none of them reads as the whole of it.
    @ViewBuilder
    private func notes(_ page: HomeAwayDTO) -> some View {
        if model.couldNotRead, NetworkMonitor.shared.isOnline, let readAt = model.readAt {
            HomeAwayNote(title: HomeAwaySentences.old(from: NeedsYouSentences.time(readAt)), line: nil, isTrying: model.isReading) {
                Task { await model.load() }
            }
        } else if let problem = page.problem {
            HomeAwayNote(title: problem.title, line: problem.line, isTrying: model.isReading) { Task { await model.load() } }
        } else if page.isMissingSome {
            HomeAwayNote(title: HomeAwaySentences.notEverything, line: nil, isTrying: model.isReading) { Task { await model.load() } }
        }
    }

    private func atHome(_ page: HomeAwayDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            TakenCareHeading(title: HomeAwaySentences.atHome)
            if !page.rows.isEmpty {
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(page.rows) { row in
                        if row.id != page.rows.first?.id { TakenCareDivider() }
                        HomeAwayRow(row: row, busy: model.busy) { action in
                            if model.tap(action, on: row) { open(action) }
                        }
                    }
                }
            } else if let words = page.nothingLine {
                line(words)
            }
            if !page.rows.isEmpty, let words = page.nothingLine { line(words).padding(.top, Spacing.s3) }
            if let alone = page.alone {
                line(alone.line).padding(.top, Spacing.s3)
                TakenCareWideButton(title: alone.label, identifier: "away.messages") { open(alone.link) }
                    .padding(.top, Spacing.s3)
            } else if let asked = page.askedLine {
                line(asked, icon: .users).padding(.top, 14)
            }
            if let mail = page.mailLine { line(mail, icon: .mail).padding(.top, 10) }
        }
    }

    private func line(_ words: String, icon: PantopusIcon? = nil) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
            if let icon {
                Icon(icon, size: 15, color: Theme.Color.appTextSecondary)
                    .accessibilityHidden(true)
            }
            Text(words)
                .scaledFont(15)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 2)
    }

    private func plans(_ plans: [HomeAwayDTO.Plan]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            TakenCareHeading(title: HomeAwaySentences.plans)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(plans, id: \.self) { plan in
                    if plan != plans.first { TakenCareDivider() }
                    TakenCareRow(
                        look: .of("plan_requests"),
                        title: plan.title,
                        line: plan.line,
                        opens: plan.link != nil,
                        identifier: "away.plan"
                    ) { if let link = plan.link { open(link) } }
                }
            }
        }
    }

    private func goesOn(_ rows: [AITakenCareRowDTO]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            TakenCareHeading(title: HomeAwaySentences.goesOn)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(rows) { row in
                    if row.id != rows.first?.id { TakenCareDivider() }
                    careRow(row, identifier: "away.goesOn")
                }
            }
        }
    }

    /// The dates for another home.
    private func others(_ others: [HomeAwayDTO.Other]) -> some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            ForEach(others) { other in
                if other.id != others.first?.id { TakenCareDivider() }
                TakenCareRow(look: .of("home_invite"), title: other.title, line: other.line, identifier: "away.other") {
                    if case let .away(id)? = PageOver(link: other.link), let beneath, beneath.page == .away(id: id) {
                        beneath.goBack()
                    } else {
                        open(other.link)
                    }
                }
            }
        }
        .padding(.top, Spacing.s5)
    }

    /// "Turn these back on?", after a trip.
    private func again(_ turnOn: HomeAwayDTO.TurnOn) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            TakenCareHeading(title: turnOn.title)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(turnOn.rows) { row in
                    if row.id != turnOn.rows.first?.id { TakenCareDivider() }
                    careRow(row, identifier: "away.turnOn")
                }
            }
            TakenCareWideButton(
                title: HomeAwaySentences.leaveOff,
                isEnabled: model.busy == nil && NetworkMonitor.shared.isOnline,
                identifier: "away.leaveOff"
            ) { model.leaveOff() }
                .padding(.top, Spacing.s3)
        }
    }

    /// One thing Pantopus does: "Pause", "Turn on", or its page.
    private func careRow(_ row: AITakenCareRowDTO, identifier: String) -> some View {
        let isOn = row.state == "on"
        let control = row.buttons.first { $0.known == (isOn ? .pause : .turnOn) }
        let link = row.buttons.first { $0.known == .open }?.link
        return TakenCareRow(
            look: isOn ? .of(row.kind) : .off,
            title: row.title,
            line: row.line,
            opens: control == nil && link != nil,
            button: control.map { control in
                TakenCareRow.RowButton(
                    title: control.label,
                    isBusy: model.busy == row.id,
                    isEnabled: NetworkMonitor.shared.isOnline && model.busy == nil
                ) {
                    guard !model.hasJustMoved else { return }
                    if isOn { model.pausing = row } else { model.turnOn(row) }
                }
            },
            identifier: identifier
        ) { if let link { open(link) } }
    }

    // MARK: Where things lead

    private func links(_ page: HomeAwayDTO) -> [HomeAwayDTO.Action] {
        page.actions.filter { $0.known == .open }
    }

    private func open(_ action: HomeAwayDTO.Action) {
        if let link = action.link { open(link) }
    }

    private func open(_ link: String) {
        guard !model.hasJustMoved else { return }
        if let task = NeedsYouThing.TaskRef(link: link) {
            // Over this page, so Back comes back to it.
            self.task = task
        } else if link.hasSuffix("mailbox/vacation"), let onDates {
            onDates()
        } else if link == "pantopus://chat", let tabs {
            tabs.openMessages()
        } else {
            if link.hasSuffix("mailbox/vacation") { HomeAwayDates.ask() }
            PagesOver.open(link, over: pages, tabs: tabs)
        }
    }
}

extension NeedsYouThing.TaskRef {
    /// `pantopus://homes/:id/tasks/:taskId`.
    init?(link: String) {
        let parts = link.replacingOccurrences(of: "pantopus://", with: "").split(separator: "/").map(String.init)
        guard parts.count == 4, parts[0] == "homes", parts[2] == "tasks" else { return nil }
        self.init(homeId: parts[1], taskId: parts[3])
    }
}

/// The page as Today opens it, and as the travel dates do.
struct HomeAwayPage: View {
    /// Which of two trips; nil: the one they are on, or the next.
    var tripId: String?
    var onDates: (() -> Void)?
    let onBack: () -> Void

    var body: some View {
        HomeAwayView(model: HomeAwayModel(tripId: tripId), onDates: onDates, onBack: onBack)
            .readableColumn()
            .toolbar(.hidden, for: .navigationBar)
            // As the travel dates are.
            .hiddenInAppSwitcher()
    }
}
