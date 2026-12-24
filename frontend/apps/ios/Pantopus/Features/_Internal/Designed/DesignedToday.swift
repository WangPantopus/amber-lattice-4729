//
//  DesignedToday.swift
//  Pantopus
//
//  Debug builds only: Today as the designed screens show it, made of the app's own sky, Ask bar, cards and rows, with
//  made-up content. A tap on a button opens the made-up decision it leads to, as the real page will.
//

#if DEBUG

import SwiftUI

/// What the made-up Today shows.
struct DesignedDay: Equatable {
    enum Middle: Equatable {
        case needs(NeedsYouAnswer)
        case unread(NeedsYouAnswer.Words)
        case idea(RightNowIdea)
        case loading
        case couldNotLoad
        /// Notifications were off, so nothing was ordered.
        case notOrdered
        case away
        case none
    }

    enum Sky: Equatable {
        case morning, sunny, partly, snow, none, broken
    }

    var sky = Sky.morning
    var middle: Middle
    var place = "14 Alder Lane, Camas"
    var date = "Tue, Mar 2"
    var age: String?
    var isUpdating = false
    var takingCare: String? = "Pantopus is taking care of 4 things"
    var showsHours = false
    var comingUp = false
    var around = false
}

struct DesignedTodayView: View {
    let day: DesignedDay
    /// The decision that opens by itself, once the page knows its room: beside it or over it, as after a tap.
    private let opens: Decision?
    @State private var decision: Decision?
    @State private var ideas = 0
    @State private var toast: ToastMessage?
    @State private var showsAll = false
    @State private var showsCare = false
    @Environment(\.dynamicTypeSize) private var typeSize

    init(day: DesignedDay, decision: Decision? = nil) {
        self.day = day
        opens = decision
    }

    var body: some View {
        VStack(spacing: 0) {
            DesignedHeader(place: day.place, date: day.date, half: day.middle == .away ? nil : day.around ? .around : .home)
            ScrollView {
                if day.around { around } else { home }
            }
            .placeColumnsWiden()
        }
        .background(Theme.Color.appBg)
        .decision($decision) { shown, tap in decision = DesignedFlow.next(shown, tap) }
        .opensDesigned(opens, in: $decision)
        .navigationDestination(isPresented: $showsAll) { DesignedNeedsList() }
        .navigationDestination(isPresented: $showsCare) { DesignedCareView() }
        .overlay(alignment: .bottom) {
            if let toast {
                ToastView(message: toast).padding(.bottom, Spacing.s6).dismissToast(after: toast) { self.toast = nil }
            }
        }
    }

    // MARK: At home

    private var home: some View {
        PlaceColumns(groupsOnPhones: true) {
            if let age = day.age {
                Group {
                    if day.middle == .away {
                        DecisionNote(note: Decision.Note(words: age, tone: .warning, icon: .wifiOff))
                    } else {
                        TodayAgeLine(words: age, isUpdating: day.isUpdating)
                    }
                }
                .placeColumn(.leading, order: 0)
            }
            if typeSize.isAccessibilitySize {
                middle.placeColumn(.leading, order: 1)
            }
            VStack(alignment: .leading, spacing: Spacing.s4) {
                sky
                if day.middle != .away {
                    TodayAskBar { toast = ToastMessage(text: "Ask Pantopus opens here.") }
                }
            }
            .padding(.top, Spacing.s3)
            .placeColumn(.leading, order: 2, trimsTop: Spacing.s3)
            if !typeSize.isAccessibilitySize {
                middle.placeColumn(.trailing, order: 3, trimsTop: Spacing.s5)
            }
            if day.showsHours, let weather = DesignedWeather.data(day.sky) {
                TodayHourlyStrip(weather: weather, sun: nil, alerts: [], calendar: .autoupdatingCurrent)
                    .padding(.top, Spacing.s4)
                    .placeColumn(.leading, order: 4)
            }
            if day.comingUp {
                comingUp.placeColumn(.leading, order: 5)
            }
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s10)
    }

    @ViewBuilder private var sky: some View {
        if let weather = DesignedWeather.data(day.sky) {
            TodaySkyHero(data: weather, sun: nil, calendar: DesignedWeather.calendar(day.sky))
        } else if day.sky == .broken {
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .fill(Theme.Color.appSurfaceSunken)
                .frame(height: 172)
                .overlay(Icon(.cloudOff, size: 34, color: Theme.Color.appTextSecondary))
        } else if day.sky == .none {
            RoundedRectangle(cornerRadius: Radii.xl, style: .continuous)
                .fill(Theme.Color.appSurfaceSunken)
                .frame(height: 172)
        }
    }

    @ViewBuilder private var middle: some View {
        VStack(alignment: .leading, spacing: 0) {
            switch day.middle {
            case let .needs(answer):
                NeedsYouNowCard(
                    model: NeedsYouNowModel(showing: answer),
                    onOpen: { _ in showsAll = true },
                    onAct: { thing, act in tap(thing, act) },
                    onShowAll: { showsAll = true }
                )
            case let .unread(words):
                Text(NeedsYouSentences.title)
                    .scaledFont(17, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
                    .padding(.top, Spacing.s5)
                    .padding(.bottom, 10)
                NeedsYouUnreadCard(words: words, isTrying: false) { toast = ToastMessage(text: "Trying again\u{2026}") }
            case .idea:
                let idea = DesignedDays.ideas[ideas % DesignedDays.ideas.count]
                RightNowCard(
                    idea: idea,
                    isOpenBeside: decision?.id == "lunch" && WideLayout.isBigScreen,
                    onYes: { decision = DesignedDecisions.lunch },
                    onNo: { ideas += 1 }
                )
            case .loading:
                NeedsYouSkeleton().padding(.top, Spacing.s5)
            case .couldNotLoad:
                DesignedCouldNotLoad { toast = ToastMessage(text: "Trying again\u{2026}") }.padding(.top, Spacing.s4)
            case .notOrdered:
                notOrdered
            case .away:
                away
            case .none:
                EmptyView()
            }
            if let words = day.takingCare {
                TakingCareLine(words: words, isPaused: false) { showsCare = true }
                    .padding(.top, Spacing.s2)
            }
        }
    }

    private func tap(_ thing: NeedsYouThing, _ act: NeedsYouAct) {
        switch act.label {
        case "Skip today": toast = ToastMessage(text: "Skipped. You weren\u{2019}t charged.", kind: .success)
        case "Change": decision = DesignedDecisions.change
        case "See lunch": decision = DesignedDecisions.lunch
        default: toast = ToastMessage(text: "\(thing.title): \(act.label)")
        }
    }

    /// "No coffee ordered today", with a way out of each cause.
    private var notOrdered: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(NeedsYouSentences.title)
                .scaledFont(17, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .padding(.horizontal, 2)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DecisionView(
                    decision: Decision(
                        id: "coffee.off",
                        look: NeedsYouLook(.bellOff, Theme.Color.warning, Theme.Color.warningBg),
                        title: "No coffee ordered today",
                        subtitle: "Notifications are off, so we couldn\u{2019}t tell you first. You weren\u{2019}t charged.",
                        acts: [
                            Decision.Act(id: "on", title: "Turn on notifications"),
                            Decision.Act(id: "order", title: "Order it now for $6.25", style: .outlined)
                        ]
                    ),
                    choice: .constant(nil)
                ) { _ in toast = ToastMessage(text: "Made up: nothing is ordered.") }
                    .padding(.vertical, Spacing.s4)
            }
        }
        .padding(.top, Spacing.s5)
    }

    private var away: some View {
        VStack(spacing: Spacing.s3) {
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                NeedsYouLead(
                    thing: NeedsYouThing(
                        id: "free",
                        kind: "plan_alert",
                        title: "You\u{2019}re free until 9:45",
                        subtitle: "Then it\u{2019}s a 12-minute walk to your 10:00.",
                        look: NeedsYouLook(.navigation, Theme.Color.home, Theme.Color.homeBg)
                    ),
                    onOpen: {},
                    onAct: { _ in }
                )
            }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                TakenCareRow(
                    look: NeedsYouLook(.home, Theme.Color.home, Theme.Color.homeBg),
                    title: "Home is covered",
                    line: "Sam has Biscuit. Priya has the packages.",
                    identifier: "away.home"
                ) { toast = ToastMessage(text: "Home while you\u{2019}re away") }
            }
        }
        .padding(.top, Spacing.s4)
    }

    private var comingUp: some View {
        VStack(alignment: .leading, spacing: 0) {
            PlaceSectionHeading(title: "Coming up at home") {
                PlaceInlineAction(title: "Calendar", identifier: "designed.calendar") {}
            }
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                DatedRow(day: "MAR", number: 4, title: "Garbage and recycling", line: "Thursday") {}
                TakenCareDivider()
                DatedRow(day: "MAR", number: 6, title: "Saturday walk", line: "9:00 AM \u{00B7} 5 going") {}
                TakenCareDivider()
                DatedRow(day: "MAR", number: 9, title: "Denver", line: "Tuesday to Friday") {}
            }
        }
    }

    // MARK: Around you

    /// The pick, then the news; side by side where there is room for both.
    private var around: some View {
        WideColumns {
            RightNowCard(
                idea: DesignedDays.walks[ideas % DesignedDays.walks.count],
                topSpace: Spacing.s2,
                onYes: { toast = ToastMessage(text: "Directions open here.") },
                onNo: { ideas += 1 }
            )
            .placeColumn(.leading, order: 0)
            VStack(alignment: .leading, spacing: 0) {
                PlaceSectionHeading(title: "Around Camas")
                PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                    ForEach(DesignedDays.news, id: \.title) { item in
                        if item.title != DesignedDays.news.first?.title { PlaceRowDivider() }
                        VStack(alignment: .leading, spacing: 4) {
                            Text(item.title).scaledFont(16, weight: .semibold).foregroundStyle(Theme.Color.appText)
                            Text(item.line).scaledFont(14).foregroundStyle(Theme.Color.appTextSecondary)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.vertical, 14)
                    }
                }
            }
            .placeColumn(.trailing, order: 1, trimsTop: Spacing.s5)
        }
        .padding(.horizontal, Spacing.s4)
        .padding(.bottom, Spacing.s10)
    }
}

extension View {
    /// Opens `decision` a moment after the page is there: a panel beside the page is laid out from the page's own width.
    func opensDesigned(_ decision: Decision?, in shown: Binding<Decision?>) -> some View {
        task {
            guard let decision, shown.wrappedValue == nil else { return }
            try? await Task.sleep(for: .milliseconds(500))
            shown.wrappedValue = decision
        }
    }
}

/// "Couldn't load your day", as the real Today says it.
private struct DesignedCouldNotLoad: View {
    let onTryAgain: () -> Void

    var body: some View {
        PlaceGroupSurface(horizontalPadding: 18) {
            VStack(alignment: .leading, spacing: Spacing.s2) {
                Text(NeedsYouSentences.dayTitle).scaledFont(19, weight: .semibold).foregroundStyle(Theme.Color.appText)
                Text("It may be your connection, or it may be us. Things you\u{2019}ve set up, like weekday coffee, may still go ahead.")
                    .scaledFont(15)
                    .foregroundStyle(Theme.Color.appTextSecondary)
                DecisionButton(act: Decision.Act(id: "again", title: NeedsYouSentences.tryAgain), action: onTryAgain)
                    .padding(.top, Spacing.s2)
            }
            .fixedSize(horizontal: false, vertical: true)
            .padding(.vertical, 18)
        }
    }
}

/// Today's own header, drawn for the pictures: it opens nothing here.
struct DesignedHeader: View {
    let place: String
    var date = "Tue, Mar 2"
    var half: TodayHalf?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(spacing: Spacing.s2) {
            HStack(alignment: .top) {
                Icon(.menu, size: 22, color: Theme.Color.appText).frame(width: 40, height: 40)
                if !typeSize.isAccessibilitySize { words }
                Spacer(minLength: 0)
                Icon(.search, size: 21, color: Theme.Color.appText).frame(width: 40, height: 40)
                Icon(.plus, size: 19, strokeWidth: 2.6, color: Theme.Color.appTextInverse)
                    .frame(width: 34, height: 34)
                    .background(Theme.Color.primarySolid, in: Circle())
                    .frame(width: 40, height: 40)
                Icon(.messageCircle, size: 21, color: Theme.Color.appText).frame(width: 40, height: 40)
            }
            .padding(.horizontal, Spacing.s2)
            // As the real page does it: a line of its own at the largest sizes, which stops growing before it takes the page.
            if typeSize.isAccessibilitySize {
                words
                    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Spacing.s4)
            }
            if let half {
                TodayHalfSwitch(half: .constant(half))
                    .padding(.horizontal, Spacing.s4)
            }
        }
        .padding(.vertical, Spacing.s2)
        .accessibilityHidden(true)
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                Text("Today").scaledFont(22, weight: .bold).foregroundStyle(Theme.Color.appText)
                Text(date).scaledFont(14, weight: .semibold).foregroundStyle(Theme.Color.appTextMuted)
            }
            Text(place).scaledFont(13, weight: .medium).foregroundStyle(Theme.Color.appTextMuted)
        }
    }
}

#endif
