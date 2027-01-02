//
//  CrewDayGrowView.swift
//  Pantopus
//
//  "Grow my Crew Day": the coming days that still take homes, what one more would bring, and what the crew can do by hand. Each
//  step opens the page it is done on; nothing here sends or changes anything by itself.
//

import SwiftUI

struct CrewDayGrowView: View {
    let businessId: String
    let onBack: @MainActor () -> Void
    let open: CrewDayOpen
    @State private var phase = CrewDayPhase<CrewDayGrowDTO>.loading
    /// Counts the reads: only the last one's answer stands, so an older one never brings back what was refused since.
    @State private var turn = 0

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Grow my Crew Day", onBack: onBack, action: nil, scalesType: true)
            if let now = phase.value {
                CrewDayColumns(onRefresh: load) { sections(now) }
            } else {
                CrewDayPhaseNote(phase: phase, gone: "This isn't available here") { await load() }
            }
        }
        .readsAgain(every: .seconds(60)) { await load() }
        .onReceive(NotificationCenter.default.publisher(for: .crewDaysChanged)) { _ in Task { await load() } }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.grow")
    }

    private func load() async {
        turn += 1
        let mine = turn
        do {
            let now: CrewDayGrowDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.grow(businessId: businessId))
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
    private func sections(_ now: CrewDayGrowDTO) -> some View {
        if let closed = now.paidRoutes?.closedText {
            CrewDayStateCard(tone: "info", title: "New paid bookings are closed", words: closed) { EmptyView() }
                .accessibilityIdentifier("crewDay.grow.closed")
                .crewDaySection(.leading, -1)
        }
        if now.days.isEmpty {
            CrewDayStateCard(tone: "neutral", title: "No coming days with room", words: now.emptyText) { EmptyView() }
                .crewDaySection(.leading, 0)
        }
        // The soonest first: on a big screen left, then right.
        ForEach(Array(now.days.enumerated()), id: \.element.id) { index, day in
            CrewDayGrowCard(day: day) { step(day, $0) }
                .crewDaySection(index.isMultiple(of: 2) ? .leading : .trailing, index)
        }
        if let more = now.moreText, !more.isEmpty {
            CrewDayWords(text: more, isQuiet: true).crewDaySection(.leading, now.days.count)
        }
    }

    private func step(_ day: CrewDayGrowDTO.Day, _ step: CrewDayGrowCard.Step) {
        switch step {
        case .day: open(.crewDay(.crewDay(businessId: businessId, dayId: day.id)))
        case .share: open(.crewDay(.crewDay(businessId: businessId, dayId: day.id, opens: .share)))
        case .invite: open(.crewDay(.crewDay(businessId: businessId, dayId: day.id, opens: .invite)))
        // Places, and whether homes nearby find it, are the day's own form.
        case .edit: open(.crewDay(.editDay(businessId: businessId, dayId: day.id)))
        }
    }
}

struct CrewDayGrowCard: View {
    enum Step {
        case day, share, invite, edit
    }

    let day: CrewDayGrowDTO.Day
    let onStep: @MainActor (Step) -> Void

    var body: some View {
        CrewDayPanel(identifier: "crewDay.grow.day") {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                Text(day.title)
                    .scaledFont(17, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                CrewDayWhen(text: [day.dateText, day.windowText].compactMap { $0 }.joined(separator: ", "))
            }
            CrewDayWords(text: day.placesText)
            ForEach(room, id: \.self) { CrewDayWords(text: $0, isQuiet: true) }
            if let interest = day.interestText, !interest.isEmpty { CrewDayQuietLine(icon: .users, text: interest) }
            if let more = day.oneMore, !more.text.isEmpty { oneMore(more) }
            ForEach(day.actions) { step($0) }
            CrewDayQuietButton(title: "Open this day") { onStep(.day) }.accessibilityIdentifier("crewDay.grow.open")
        }
    }

    /// The time that's left, and whether one more home fits in it.
    private var room: [String] {
        [day.freeText, day.fitsText].compactMap { $0 }.filter { !$0.isEmpty }
    }

    private func oneMore(_ more: CrewDayGrowDTO.OneMore) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            CrewDayWords(text: more.text)
            ForEach(more.under, id: \.self) { CrewDayWords(text: $0, isQuiet: true) }
        }
        .padding(Spacing.s3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Color.businessBg, in: RoundedRectangle(cornerRadius: Radii.md, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("crewDay.grow.oneMore")
    }

    /// A step this app doesn't know has no page here, and is left out.
    @ViewBuilder
    private func step(_ step: CrewDayGrowDTO.Step) -> some View {
        if let (goes, icon) = Self.known[step.key] {
            VStack(alignment: .leading, spacing: Spacing.s1) {
                if let text = step.text, !text.isEmpty { CrewDayWords(text: text) }
                CrewDayIconButton(title: step.label, icon: icon) { onStep(goes) }
                    .accessibilityIdentifier("crewDay.grow.\(step.key)")
            }
        }
    }

    private static let known: [String: (Step, PantopusIcon)] = [
        "share": (.share, .share), "invite": (.invite, .userPlus), "add_place": (.edit, .plus), "be_found": (.edit, .mapPin)
    ]
}
