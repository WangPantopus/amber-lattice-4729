//
//  YourWeekView.swift
//  Pantopus
//
//  "Your week" (`docs/product/autopilot-v2/07-ui-design-spec.md`, section 8), ready on Sunday: a few jobs for the house,
//  added with one tap and undone with another, then what sends a message, one question at a time with its exact words. A
//  phone: one after the other. Two columns where they fit (the open Duo, an iPad): the house on the left, the question on
//  the right. An iPad wide enough: the week as seven days across, with what is on each day already.
//

import SwiftUI

struct YourWeekView: View {
    let model: YourWeekModel
    let onBack: () -> Void
    /// "Taken care of": where a request to someone at home can be taken back, and where everything is resumed.
    var onTakenCareOf: () -> Void = {}
    /// Opens a plan, or a task on a day.
    var onOpen: (String) -> Void = { _ in }
    @State private var width: CGFloat = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The narrowest page that holds seven days across with a word on a line.
    private static let sevenDays: CGFloat = 980
    private static let topMark = "top"
    private static let peopleMark = "people"

    private var isSevenAcross: Bool {
        WideLayout.isBigScreen && width >= Self.sevenDays && !typeSize.isAccessibilitySize
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            bar
            ScrollViewReader { scroll in
                ScrollView {
                    VStack(alignment: .leading, spacing: Spacing.s0) {
                        bar.scrolling
                        if let words = model.ageLine { TodayAgeLine(words: words, isUpdating: false) }
                        content
                    }
                    .wideColumnsMargins(Spacing.s4)
                    .padding(.bottom, Spacing.s10)
                    .id(Self.topMark)
                    .animation(reduceMotion ? nil : .snappy(duration: 0.28), value: model.week)
                    .buttonsClearOfCrease()
                }
                .readsCreaseForButtons()
                // "3 added for the house" stands at the top, where the jobs were.
                .onChange(of: model.added?.id) { _, added in
                    if added != nil { scroll.scrollTo(Self.topMark, anchor: .top) }
                }
                // The next question starts at its first word, not behind the bar at the foot.
                .onChange(of: asking) { before, asking in
                    guard asking != nil, before != nil || model.added == nil else { return }
                    withAnimation(reduceMotion ? nil : .snappy(duration: 0.28)) { scroll.scrollTo(Self.peopleMark, anchor: .top) }
                    // Again once it has its full height: a longer question may only then need the room.
                    Task {
                        try? await Task.sleep(for: .milliseconds(400))
                        withAnimation(reduceMotion ? nil : .snappy(duration: 0.2)) { scroll.scrollTo(Self.peopleMark, anchor: .top) }
                    }
                }
            }
            .refreshable { await model.load() }
            .wideColumnsScreen()
        }
        .frame(minWidth: 0, maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .background(Theme.Color.appBg)
        .offlineBanner(isOffline: !NetworkMonitor.shared.isOnline)
        .task { await model.load() }
        .refreshesOnStoreChange { await model.load() }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            model.watchClosing()
            Task { await model.load() }
        }
        .onChange(of: model.isOff, initial: true) { _, off in if off { onBack() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.screen")
    }

    private var bar: TakenCareTopBar {
        TakenCareTopBar(
            title: model.week?.title ?? YourWeekSentences.title,
            subtitle: model.hasClosed ? nil : model.week?.line,
            onBack: onBack,
            titleScrolls: true
        )
    }

    @ViewBuilder private var content: some View {
        if model.week == nil {
            if model.couldNotRead {
                EmptyState(
                    icon: .cloudOff,
                    headline: YourWeekSentences.unreadTitle,
                    subcopy: YourWeekSentences.unreadLine,
                    cta: EmptyState.CTA(title: YourWeekSentences.tryAgain) { await model.load() }
                )
                .padding(.top, Spacing.s16)
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("yourWeek.unread")
            } else {
                YourWeekSkeleton()
            }
        } else if model.hasClosed {
            YourWeekEndCard(state: "over", words: YourWeekSentences.closed)
                .padding(.top, Spacing.s3)
        } else if isSevenAcross, let week = model.week, week.days.count == 7 {
            across(week)
        } else {
            columns
        }
    }

    // MARK: One column, or the house beside the question

    private var columns: some View {
        WideColumns {
            if let problem = model.week?.problem {
                YourWeekLine(words: problem.whole)
                    .placeColumn(.leading, order: 0)
            }
            if let added = model.added {
                YourWeekAddedCard(model: model, added: added)
                    .padding(.top, Spacing.s3)
                    .placeColumn(.leading, order: 1)
            } else if hasHouse {
                YourWeekHouse(model: model)
                    .placeColumn(.leading, order: 1)
            }
            if hasQuestions {
                people
                    .placeColumn(.trailing, order: 2)
            }
            if let end = model.end {
                endCard(end)
                    .padding(.top, Spacing.s3)
                    .placeColumn(hasHouse || model.added != nil ? .trailing : .leading, order: 3)
            }
            // What could still be added, under what was.
            if model.added != nil, hasHouse {
                YourWeekHouse(model: model)
                    .placeColumn(.leading, order: 4)
            }
            if showsDays, let week = model.week {
                YourWeekDayList(days: week.days, onOpen: open)
                    .placeColumn(.trailing, order: 5)
            }
        }
    }

    private var hasHouse: Bool {
        !model.listedRows.isEmpty
    }

    private var hasQuestions: Bool {
        model.question != nil || !model.waitingFor.isEmpty || model.orphan != nil || model.unsure?.spot == .question
    }

    /// A quiet week still has its days.
    private var showsDays: Bool {
        model.week?.state == "thin" && model.week?.days.isEmpty == false
    }

    private var people: some View {
        YourWeekPeople(model: model, isUnderDays: isSevenAcross, onTakenCareOf: seeCare, onOpen: open)
            .id(Self.peopleMark)
    }

    private func open(_ link: String) {
        model.unlessJustMoved { onOpen(link) }
    }

    private func seeCare() {
        model.unlessJustMoved { onTakenCareOf() }
    }

    /// The question that was opened, or came after another.
    private var asking: String? {
        model.opened == nil && model.added == nil ? nil : model.question?.id
    }

    private func endCard(_ words: WeekDTO.Words) -> some View {
        YourWeekEndCard(
            state: model.week?.state ?? "",
            words: words,
            pageTitle: model.week?.title,
            onTakenCareOf: seeCare
        )
    }

    // MARK: Seven days across

    private func across(_ week: WeekDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            if let problem = week.problem { YourWeekLine(words: problem.whole) }
            if let added = model.added {
                YourWeekAddedCard(model: model, added: added)
                    .frame(maxWidth: 560)
                    .padding(.top, Spacing.s3)
            }
            if week.state == "thin", let end = model.end {
                endCard(end)
                    .frame(maxWidth: 560)
                    .padding(.top, Spacing.s3)
            }
            if !model.openRows.isEmpty { YourWeekLine(words: YourWeekSentences.boxes) }
            HStack(alignment: .top, spacing: 12) {
                ForEach(week.days) { day in
                    YourWeekDayColumn(day: day, model: model, onOpen: open)
                }
            }
            .padding(.top, Spacing.s5)
            if !model.openRows.isEmpty {
                YourWeekAdd(model: model, isWide: true)
                    .padding(.top, Spacing.s5)
            }
            if hasQuestions {
                people.frame(maxWidth: 620)
            }
            if week.state != "thin", let end = model.end {
                endCard(end)
                    .frame(maxWidth: 560)
                    .padding(.top, Spacing.s5)
            }
        }
    }
}

/// A sentence of the page's own, above what it is about.
struct YourWeekLine: View {
    let words: String

    var body: some View {
        Text(words)
            .scaledFont(15)
            .foregroundStyle(Theme.Color.appTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 2)
            .padding(.top, Spacing.s3)
    }
}

/// "That didn't work. Please try again.", under what it was said to.
struct YourWeekRefusal: View {
    let words: String

    var body: some View {
        Text(words)
            .scaledFont(15, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityIdentifier("yourWeek.refusal")
    }
}

/// "We couldn't tell if that went through." with "Check again": never that it failed, and nothing is sent meanwhile.
struct YourWeekUnsure: View {
    let model: YourWeekModel

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(YourWeekSentences.unsure)
                .scaledFont(15, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            NeedsYouActs(acts: [
                NeedsYouActLabel(
                    title: YourWeekSentences.checkAgain,
                    isMain: true,
                    isBusy: model.busy == YourWeekModel.checking,
                    identifier: "yourWeek.checkAgain"
                ) { Task { await model.checkAgain() } }
            ])
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.unsure")
    }
}

/// The page's words where nothing is left to do: set, a quiet week, not ready yet, closed, paused.
struct YourWeekEndCard: View {
    let state: String
    let words: WeekDTO.Words
    var pageTitle: String?
    var onTakenCareOf: () -> Void = {}
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Only a week that is set, or quiet, gets the check.
    private var look: NeedsYouLook {
        switch state {
        case "paused": .off
        case "early", "over": NeedsYouLook(.calendarClock, Theme.Color.appTextSecondary, Theme.Color.appHover)
        default: NeedsYouLook(.check, Theme.Color.success, Theme.Color.successBg)
        }
    }

    /// The page's own name isn't said twice.
    private var title: String {
        words.title == pageTitle ? words.line ?? words.title : words.title
    }

    var body: some View {
        PlaceGroupSurface(horizontalPadding: Spacing.s4) {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 14) {
                    if !typeSize.isAccessibilitySize {
                        Circle()
                            .fill(look.background)
                            .frame(width: 46, height: 46)
                            .overlay(Icon(look.icon, size: 21, strokeWidth: 2.2, color: look.tint))
                            .accessibilityHidden(true)
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        Text(title)
                            .scaledFont(19, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                        if words.title != pageTitle, let line = words.line {
                            Text(line)
                                .scaledFont(15)
                                .foregroundStyle(Theme.Color.appTextSecondary)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .accessibilityElement(children: .combine)
                if state == "paused" {
                    NeedsYouActs(acts: [
                        NeedsYouActLabel(
                            title: TakenCareSentences.title,
                            isMain: true,
                            identifier: "yourWeek.takenCareOf",
                            action: onTakenCareOf
                        )
                    ])
                }
            }
            .padding(.vertical, Spacing.s4)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("yourWeek.end")
    }
}

/// The page's shape before its first answer.
struct YourWeekSkeleton: View {
    var body: some View {
        WideColumns {
            group(rows: [150, 120, 170])
                .placeColumn(.leading, order: 0)
            group(rows: [160])
                .placeColumn(.trailing, order: 1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(YourWeekSentences.loading)
        .accessibilityIdentifier("yourWeek.loading")
    }

    private func group(rows: [CGFloat]) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s0) {
            Shimmer(width: 120, height: 18, cornerRadius: Radii.sm)
                .padding(.top, Spacing.s5)
                .padding(.bottom, Spacing.s3)
            PlaceGroupSurface(horizontalPadding: Spacing.s4) {
                ForEach(rows, id: \.self) { width in
                    HStack(spacing: Spacing.s3) {
                        Shimmer(width: 38, height: 38, cornerRadius: 11)
                        VStack(alignment: .leading, spacing: Spacing.s2) {
                            Shimmer(width: width, height: 15, cornerRadius: Radii.sm)
                            Shimmer(width: width + 40, height: 12, cornerRadius: Radii.sm)
                        }
                        Spacer(minLength: Spacing.s0)
                    }
                    .padding(.vertical, Spacing.s4)
                }
            }
        }
    }
}

extension WeekDTO.Words {
    /// "We couldn't check everything. Try again in a while."
    var whole: String {
        guard let line else { return title }
        return title.hasSuffix(".") ? "\(title) \(line)" : "\(title). \(line)"
    }
}
