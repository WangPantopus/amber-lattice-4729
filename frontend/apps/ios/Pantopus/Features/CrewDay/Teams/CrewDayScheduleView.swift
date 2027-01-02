//
//  CrewDayScheduleView.swift
//  Pantopus
//
//  Each team's week: what takes its time, and what takes everybody's. An appointment is only its time.
//

import SwiftUI

struct CrewDayScheduleView: View {
    let businessId: String
    let onBack: @MainActor () -> Void
    let open: CrewDayOpen
    @State private var phase = CrewDayPhase<CrewDayScheduleDTO>.loading
    @State private var start = CrewDayClock.fromToday(0)
    /// Counts the reads: only the last one's answer stands, so an older one never brings back what was refused since.
    @State private var turn = 0
    @Environment(\.dynamicTypeSize) private var typeSize
    private static let days = 7

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Team schedule", onBack: onBack, action: nil, scalesType: true)
            if let now = phase.value {
                // Over both columns where there are two teams or more, or the week reads as the left team's own. At the
                // largest text sizes it scrolls with the page, so it doesn't take the screen.
                let isOver = now.teams.count > 1 && !typeSize.isAccessibilitySize
                if isOver { week.wideColumnsMargins().padding(.top, Spacing.s4) }
                CrewDayColumns(onRefresh: load) {
                    if !isOver { week.crewDaySection(.leading, 0) }
                    sections(now)
                }
            } else {
                CrewDayPhaseNote(phase: phase, gone: "The schedule isn't available here") { await load() }
            }
        }
        .readsAgain(every: .seconds(60)) { await load() }
        .onChange(of: start) { Task { await load() } }
        .onReceive(NotificationCenter.default.publisher(for: .crewDaysChanged)) { _ in Task { await load() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.schedule")
    }

    private func load() async {
        turn += 1
        let (asked, mine) = (start, turn)
        do {
            let now: CrewDayScheduleDTO = try await APIClient.shared.request(
                CrewDayTeamEndpoints.schedule(businessId: businessId, from: CrewDayClock.day(asked), days: Self.days)
            )
            guard mine == turn else { return }
            phase = .loaded(now)
        } catch is CancellationError {
            return
        } catch {
            guard mine == turn || CrewDayErrors.deniesAccess(error) else { return }
            phase = .after(error, showing: phase)
        }
    }

    @ViewBuilder
    private func sections(_ now: CrewDayScheduleDTO) -> some View {
        ForEach(Array(now.teams.enumerated()), id: \.element.id) { index, team in
            panel(team.name, team.spans).crewDaySection(index.isMultiple(of: 2) ? .leading : .trailing, index + 1)
        }
        if !now.business.isEmpty {
            panel("Everybody's time", now.business).crewDaySection(.trailing, now.teams.count + 1)
        }
    }

    private var week: some View {
        let last = Calendar.current.date(byAdding: .day, value: Self.days - 1, to: start) ?? start
        return VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayHeading(text: "\(Self.short(start)) to \(Self.short(last))")
            CrewDayBeside {
                CrewDayQuietButton(title: "Earlier", icon: .chevronLeft, fills: false) { move(-Self.days) }
                    .accessibilityIdentifier("crewDay.schedule.earlier")
                CrewDayQuietButton(title: "Later", icon: .chevronRight, fills: false) { move(Self.days) }
                    .accessibilityIdentifier("crewDay.schedule.later")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func move(_ days: Int) {
        start = Calendar.current.date(byAdding: .day, value: days, to: start) ?? start
        phase = .loading
    }

    private static func short(_ date: Date) -> String {
        date.formatted(.dateTime.month(.abbreviated).day())
    }

    private func panel(_ title: String, _ spans: [CrewDayScheduleDTO.Entry]) -> some View {
        CrewDayPanel(title: title, identifier: "crewDay.schedule.team") {
            if spans.isEmpty { CrewDayWords(text: "Nothing planned.", isQuiet: true) }
            ForEach(Array(spans.enumerated()), id: \.offset) { _, entry in line(entry) }
        }
    }

    @ViewBuilder
    private func line(_ entry: CrewDayScheduleDTO.Entry) -> some View {
        if let day = entry.crewDayId, !day.isEmpty {
            CrewDayRowButton(identifier: "crewDay.schedule.day") {
                open(.crewDay(.crewDay(businessId: businessId, dayId: day)))
            } content: {
                words(entry)
            }
        } else {
            VStack(alignment: .leading, spacing: 2) { words(entry) }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
        }
    }

    @ViewBuilder
    private func words(_ entry: CrewDayScheduleDTO.Entry) -> some View {
        Text("\(entry.dateText), \(entry.timeText)")
            .scaledFont(14.5, weight: .semibold)
            .foregroundStyle(Theme.Color.appText)
        Text(Self.what(entry)).scaledFont(13.5).foregroundStyle(Theme.Color.appTextSecondary)
        ForEach(entry.shares, id: \.self) { Text($0).scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary) }
    }

    /// Only a Crew Day has a title; the rest is its kind, never whose it is. A moved visit says so before its day's title, or
    /// it reads as the same day twice.
    private static func what(_ entry: CrewDayScheduleDTO.Entry) -> String {
        if let title = entry.title, !title.isEmpty { return entry.kind == "moved_visit" ? "Moved visit: \(title)" : title }
        switch entry.kind {
        case "crew_day": return "Crew Day"
        case "moved_visit": return "Moved visit"
        case "appointment": return "Appointment"
        case "request": return "Street request"
        case "calendar": return "Calendar"
        default: return "Busy"
        }
    }
}
