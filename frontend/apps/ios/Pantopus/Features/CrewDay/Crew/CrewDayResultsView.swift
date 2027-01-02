//
//  CrewDayResultsView.swift
//  Pantopus
//
//  "Results": what a finished day left the crew, what that is made of, and its other days beside it on a big screen.
//

import SwiftUI

struct CrewDayResultsView: View {
    @State private var model: CrewDayResultsModel
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen
    private static let top = "crewDay.results.top"

    init(businessId: String, dayId: String?, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDayResultsModel(businessId: businessId, wanted: dayId))
        self.onBack = onBack
        self.open = open
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Results", onBack: onBack, action: nil, scalesType: true)
            if model.phase.value != nil {
                ScrollViewReader { proxy in
                    CrewDayColumns(onRefresh: model.load) { sections }
                        .onChange(of: model.shownId) { _, _ in
                            withAnimation { proxy.scrollTo(Self.top, anchor: UnitPoint(x: 0.5, y: 0.05)) }
                        }
                }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "Results aren't available here") { await model.load() }
            }
        }
        // Payments settle meanwhile.
        .readsAgain(every: .seconds(60)) {
            await model.load()
            await model.loadSeasons()
            await model.loadGuests()
        }
        .crewDayToast($model.toast)
        .sheet(item: $model.costs) { day in
            CrewDayCostsSheet(day: day, model: model).environment(\.mainButtonKind, .business)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.results")
    }

    @ViewBuilder private var sections: some View {
        CrewDayWords(
            text: model.isMissing ? "We couldn't find that day. These are your finished ones." : "How your Crew Days went. \(model.words)",
            isQuiet: true
        )
        .frame(maxWidth: .infinity, alignment: .leading)
        .id(Self.top)
        .crewDaySection(.leading, 0)
        if let day = model.shown {
            CrewDayResultCard(day: day).crewDaySection(.leading, 1)
            made(of: day).crewDaySection(.leading, 2)
            if day.saysItsWorth { CrewDayWorth(day: day).crewDaySection(.leading, 2) }
        } else {
            CrewDayStateCard(
                tone: "neutral",
                title: model.hasMore ? "No finished days among the newest" : "Nothing here yet",
                words: model.hasMore ? "Look at earlier days." : "Your finished Crew Days show up here."
            )
            .crewDaySection(.leading, 1)
        }
        if model.days.count > 1 { others.crewDaySection(.trailing, 3) }
        if let guests = model.guests { CrewDayGuestRatings(said: guests).crewDaySection(.trailing, 5) }
        if let seasons = model.seasons, !seasons.seasons.isEmpty { CrewDaySeasons(now: seasons).crewDaySection(.trailing, 6) }
        if model.hasMore {
            GhostButton(title: "Earlier days", isLoading: model.busy == "more", isEnabled: model.busy == nil) { await model.more() }
                .accessibilityIdentifier("crewDay.results.more")
                .crewDaySection(.trailing, 4)
        }
    }

    private func made(of day: CrewDayResultDTO) -> some View {
        CrewDayPanel(title: "What it is made of", identifier: "crewDay.results.made") {
            let rows = day.isUnknown ? Self.own(day.ownCosts) : Self.rows(day)
            if !rows.isEmpty { CrewDayRows(rows: rows) }
            if !day.isUnknown, let tax = day.taxNote, !tax.isEmpty { CrewDayWords(text: tax, isQuiet: true) }
            if let note = day.ownCosts.note, !note.isEmpty { CrewDayWords(text: "\u{201C}\(note)\u{201D}") }
            // The card above says it already.
            ForEach(day.notes.filter { !day.isUnknown || $0 != day.working?.text }, id: \.self) { CrewDayWords(text: $0, isQuiet: true) }
            CrewDayProblemNote(text: model.problem)
            if day.ownCosts.isEmpty {
                PrimaryButton(title: "Add what it cost you", isLoading: model.busy == "open") { await model.openCosts(of: day) }
                    .accessibilityIdentifier("crewDay.results.costs")
            } else {
                GhostButton(title: "Change your costs", isLoading: model.busy == "open") { await model.openCosts(of: day) }
                    .accessibilityIdentifier("crewDay.results.costs")
            }
            GhostButton(title: "See every dollar") {
                open(.crewDay(.statement(businessId: model.businessId, dayId: day.id)))
            }
            .accessibilityIdentifier("crewDay.results.statement")
        }
    }

    /// What the crew typed itself stays, also on a day without a result.
    private static func own(_ costs: CrewDayOwnCostsDTO) -> [CrewDayRows.Row] {
        [("Your work", costs.workCents), ("Your trip", costs.tripCents)].compactMap { label, cents in
            cents.map { .init(label: label, value: CrewDayMoney.text(-$0)) }
        }
    }

    private static func rows(_ day: CrewDayResultDTO) -> [CrewDayRows.Row] {
        var rows: [CrewDayRows.Row] = [.init(label: day.estimate ? "You'd get" : "You get", value: CrewDayMoney.text(day.netCents))]
        if day.taxCents != 0 { rows.append(.init(label: "Sales tax", value: CrewDayMoney.text(-day.taxCents))) }
        rows += own(day.ownCosts)
        let kept = day.leftCents.map { $0 < 0 ? "Less than it cost you" : day.estimate ? "You'd keep" : "Left for you" }
        rows.append(.init(label: kept ?? "Before your own costs", value: CrewDayMoney.text(day.resultCents), isStrong: true))
        if let minutes = day.crewMinutes, minutes > 0, let label = day.minutesText {
            rows.append(.init(label: label, value: CrewDayResultDTO.time(minutes)))
        }
        if let hour = day.perHourCents { rows.append(.init(label: "For each hour", value: CrewDayMoney.text(hour))) }
        return rows
    }

    private var others: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayHeading(text: "Your days")
            ForEach(model.days) { day in
                CrewDayRowButton(isChosen: day.id == model.shown?.id, identifier: "crewDay.results.day") {
                    model.shownId = day.id
                } content: {
                    CrewDayBeside {
                        Text(day.streetText)
                            .scaledFont(15.5, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if !day.isUnknown {
                            Text(CrewDayMoney.text(day.resultCents))
                                .scaledFont(15.5, weight: .semibold)
                                .monospacedDigit()
                                .foregroundStyle(Theme.Color.appText)
                        }
                    }
                    Text("\(day.dateText), \(day.homesText)").scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary)
                    if let mark = day.mark ?? (day.leftCents == nil && !day.isUnknown ? "Before costs" : nil) {
                        Text(mark).scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary)
                    }
                }
                .accessibilityAddTraits(day.id == model.shown?.id ? .isSelected : [])
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension CrewDayResultDTO {
    /// Nobody can say yet what the crew gets of any home that day, so the day has no result.
    var isUnknown: Bool {
        working?.all == true
    }

    /// While anything can still change.
    var mark: String? {
        estimate ? "Estimate" : settled ? nil : "Not final yet"
    }

    /// "5 hours 30 minutes".
    static func time(_ minutes: Int) -> String {
        let (hours, rest) = (minutes / 60, minutes % 60)
        return [
            hours > 0 ? "\(hours) \(hours == 1 ? "hour" : "hours")" : nil,
            rest > 0 ? "\(rest) \(rest == 1 ? "minute" : "minutes")" : nil
        ]
        .compactMap { $0 }.joined(separator: " ")
    }
}

/// The day's one number, and what it stands for.
private struct CrewDayResultCard: View {
    let day: CrewDayResultDTO

    var body: some View {
        CrewDayPanel(identifier: "crewDay.results.card") {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                CrewDayWords(text: "\(day.streetText), \(day.dateText), \(day.homesText)", isQuiet: true)
                if let mark = day.mark { CrewDayChip(text: mark, tone: "neutral") }
                if let working = day.working, working.all {
                    CrewDayWords(text: working.text)
                } else {
                    Text(CrewDayMoney.text(day.resultCents))
                        .scaledFont(32, weight: .bold)
                        .monospacedDigit()
                        .foregroundStyle(Theme.Color.appText)
                        .wholePrice()
                    CrewDayWords(text: day.resultLine)
                }
            }
            .accessibilityElement(children: .combine)
        }
    }
}
