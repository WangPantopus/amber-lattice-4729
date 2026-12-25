//
//  CafeTablePage.swift
//  Pantopus
//
//  One table request with the café's three answers, and until when it is held (contract 15, section 6.4). The café reads a
//  first name, the group's size, the day and the time. Every time is by the café's own clock.
//

import SwiftUI

struct CafeTablePage: View {
    let model: CafeTablesModel
    let id: String
    /// Somebody began to answer: a page that opened by itself is theirs now.
    var onTouched: () -> Void = {}
    let onBack: () -> Void
    /// "Offer another time", with the time chosen.
    @State private var offered: Date?

    private var bar: TakenCareTopBar {
        TakenCareTopBar(title: "Table request", onBack: back, titleScrolls: true)
    }

    /// From "Offer another time" back to the request, not out of it.
    private func back() {
        if offered == nil {
            onBack()
        } else if model.busy == nil {
            offered = nil
            model.moved()
        }
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            bar
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s0) {
                    bar.scrolling
                    if let request = model.request(id) {
                        CafeTableAnswers(model: model, request: request, offered: $offered, onTouched: onTouched)
                            .id(request.id)
                    } else if model.requests != nil {
                        // After an answer somebody else was faster with, the server says how it ended.
                        Text(model.problem(for: id) ?? "This request has ended.")
                            .scaledFont(16)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityIdentifier("cafeTables.gone")
                    } else {
                        CafeTablesUnread(model: model)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, Spacing.s4)
                .padding(.top, Spacing.s2)
                .padding(.bottom, Spacing.s10)
            }
            .readableColumnBesideFoldWhereAlone()
        }
        .background(Theme.Color.appBg)
        // The list behind may be a minute old, and a colleague may have answered since.
        .task(id: id) { await model.load() }
        .onChange(of: id) { _, _ in offered = nil }
        .accessibilityIdentifier("cafeTable.page")
    }
}

private struct CafeTableAnswers: View {
    let model: CafeTablesModel
    let request: CafeTableDTO
    /// "Offer another time", with the time chosen. The page's, whose Back leaves it.
    @Binding var offered: Date?
    let onTouched: () -> Void
    /// The café's own end of the hold, once it is changed.
    @State private var until: Date?
    @State private var asking: Question?

    /// Asked once before it is final.
    private enum Question: Identifiable {
        case no, takeBack, stop

        var id: Self {
            self
        }
    }

    private var hold: CafeHold {
        CafeHold(request: request)
    }

    private var table: Date {
        offered ?? hold.asked
    }

    private var end: Date? {
        until ?? hold.proposed(for: table)
    }

    private var endFits: Bool {
        end.map { hold.fits($0, table: table) } ?? false
    }

    private var isOnline: Bool {
        NetworkMonitor.shared.isOnline
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s5) {
            PlaceGroupSurface(horizontalPadding: Spacing.s5) {
                VStack(alignment: .leading, spacing: 18) {
                    DecisionView(decision: decision, choice: .constant(nil), part: .reading) { _ in }
                    if offered != nil { time }
                    if request.action(.hold) != nil { holds }
                    DecisionView(decision: decision, choice: .constant(nil), part: .acting) { tapped($0) }
                }
                .padding(.vertical, Spacing.s5)
            }
            .accessibilityIdentifier("cafeTable.\(request.state)")
            if offered == nil { stops }
        }
        .alert(
            asking.map(title) ?? "",
            isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
            presenting: asking,
            actions: { question in
                Button(yes(question), role: question == .no ? nil : .destructive) { confirmed(question) }
                Button(no(question), role: .cancel) {}
            },
            message: { question in
                if let line = line(question) { Text(line) }
            }
        )
        .onChange(of: offered) { _, now in if now == nil { until = nil } else { onTouched() } }
        .onChange(of: until) { _, now in if now != nil { onTouched() } }
        .onChange(of: request.state) { _, _ in
            offered = nil
            until = nil
        }
    }

    // MARK: What it says

    private var decision: Decision {
        let words = isOnline ? model.problem(for: request.id) : TableWords.offline
        let note = words.map { Decision.Note(words: $0, tone: .warning, icon: isOnline ? .alertCircle : .wifiOff) }
        if offered != nil {
            return Decision(
                id: "cafeTable.time",
                look: .cafeTable,
                title: "Offer another time",
                subtitle: "\(request.from)\nAsked for: \(request.line)",
                note: note,
                acts: [offer, back],
                ifNothing: request.nothingLine,
                side: .business
            )
        }
        var facts = request.noteNamesThem ? [] : [Decision.Fact(icon: .users, title: request.from)]
        if let line = request.note { facts.append(Decision.Fact(icon: .info, title: line)) }
        if request.isAsked, let line = request.answerLine { facts.append(Decision.Fact(icon: .clock, title: line)) }
        return Decision(
            id: "cafeTable.\(request.state)",
            look: .cafeTable,
            title: request.title,
            subtitle: request.whenAndWhere,
            facts: facts,
            note: note,
            acts: acts,
            pairsQuietActs: true,
            ifNothing: request.isAsked ? request.nothingLine : nil,
            side: .business
        )
    }

    private var acts: [Decision.Act] {
        var acts: [Decision.Act] = []
        if let yes = request.action(.hold) { acts.append(act("hold", yes.label, .hold, fits: endFits)) }
        if let other = request.action(.otherTime) { acts.append(act("time", other.label, nil, style: .outlined)) }
        if let no = request.action(.no) { acts.append(act("no", no.label, .no, style: .outlined)) }
        if let back = request.action(.takeBack) { acts.append(act("takeBack", back.label, .takeBack, style: .outlined)) }
        return acts
    }

    private func act(
        _ id: String,
        _ title: String,
        _ kind: TableActionDTO.Kind?,
        style: Decision.Act.Style = .filled,
        fits: Bool = true
    ) -> Decision.Act {
        let isBusy = kind != nil && model.busy(for: request.id) == kind?.rawValue
        return Decision.Act(
            id: id,
            title: isBusy ? "Saving\u{2026}" : title,
            style: style,
            isBusy: isBusy,
            isEnabled: model.busy == nil && isOnline && fits
        )
    }

    private var offer: Decision.Act {
        act("offer", "Offer \(PlanFormat.time(table, calendar: hold.calendar))", .otherTime, fits: timeFits && endFits)
    }

    private var back: Decision.Act {
        Decision.Act(id: "back", title: "Back", style: .quiet, isEnabled: model.busy == nil)
    }

    // MARK: The time and the hold

    /// Another time, on the same day.
    private var timeFits: Bool {
        guard let offered else { return false }
        return offered > Date().addingTimeInterval(3600) && abs(offered.timeIntervalSince(hold.asked)) >= 60
    }

    private var time: some View {
        DatePicker(
            selection: Binding(get: { offered ?? hold.asked }, set: { offered = $0 }),
            in: day,
            displayedComponents: .hourAndMinute
        ) {
            Text("What time, the same day?")
                .scaledFont(16, weight: .semibold)
                .foregroundStyle(Theme.Color.appText)
        }
        .clock(of: hold)
        .accessibilityIdentifier("cafeTable.time")
    }

    private var day: ClosedRange<Date> {
        let start = hold.calendar.startOfDay(for: hold.asked)
        let last = hold.calendar.date(byAdding: DateComponents(day: 1, minute: -1), to: start) ?? hold.asked
        return start...last
    }

    private var holds: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            DatePicker(
                selection: Binding(get: { end ?? table }, set: { until = $0 }),
                in: ...max(table, end ?? table),
                displayedComponents: [.date, .hourAndMinute]
            ) {
                Text("Hold it until")
                    .scaledFont(16, weight: .semibold)
                    .foregroundStyle(Theme.Color.appText)
            }
            .clock(of: hold)
            .accessibilityIdentifier("cafeTable.until")
            if !endFits {
                Text("At least an hour from now, and not after the table itself.")
                    .scaledFont(14, weight: .semibold)
                    .foregroundStyle(Theme.Color.warningStrong)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .disabled(model.busy != nil)
    }

    // MARK: Answering

    private func tapped(_ tap: DecisionTap) {
        guard case let .act(id, _) = tap, model.busy == nil, !model.hasJustMoved else { return }
        switch id {
        case "hold": send(.hold, CafeTableAnswerBody(answer: .hold, until: end.map(CafeHold.string)))
        case "time":
            offered = hold.asked
            model.moved()
        case "offer":
            send(.otherTime, CafeTableAnswerBody(answer: .otherTime, at: CafeHold.string(table), until: end.map(CafeHold.string)))
        case "no": asking = .no
        case "takeBack": asking = .takeBack
        default:
            offered = nil
            until = nil
            model.moved()
        }
    }

    private func send(_ kind: TableActionDTO.Kind, _ body: CafeTableAnswerBody) {
        Task { await model.answer(request, kind, body) }
    }

    private func confirmed(_ question: Question) {
        switch question {
        case .no: send(.no, CafeTableAnswerBody(answer: .no))
        case .takeBack: send(.takeBack, CafeTableAnswerBody(answer: .takeBack))
        case .stop: send(.stop, CafeTableAnswerBody(answer: .stop))
        }
    }

    /// Small, under the card: for everyone's requests, not for this one.
    @ViewBuilder private var stops: some View {
        if let stop = request.action(.stop) {
            DecisionButton(act: Decision.Act(
                id: "stop",
                title: model.busy(for: request.id) == stop.kind ? "Saving\u{2026}" : stop.label,
                style: .quiet,
                isEnabled: model.busy == nil && isOnline
            )) { asking = .stop }
        } else if let line = request.stopLine {
            Text(line)
                .scaledFont(14)
                .foregroundStyle(Theme.Color.appTextSecondary)
                .frame(maxWidth: .infinity)
                .multilineTextAlignment(.center)
        }
    }

    private func title(_ question: Question) -> String {
        switch question {
        case .no: "Tell \(request.firstName) you can\u{2019}t?"
        case .takeBack: "Tell \(request.firstName) you can\u{2019}t hold it?"
        case .stop: "Stop getting requests like this?"
        }
    }

    private func line(_ question: Question) -> String? {
        switch question {
        case .no: nil
        case .takeBack: "You can\u{2019}t hold it again after this."
        case .stop:
            "Requests that wait are answered with \u{201C}We can\u{2019}t\u{201D}. "
                + "You can turn them on again in your storefront settings."
        }
    }

    private func yes(_ question: Question) -> String {
        question == .stop ? "Stop them" : "Tell \(request.firstName)"
    }

    private func no(_ question: Question) -> String {
        switch question {
        case .no: "Not yet"
        case .takeBack: "Keep holding it"
        case .stop: "Keep getting them"
        }
    }
}

private extension View {
    /// The café's clock, whatever the phone's is.
    func clock(of hold: CafeHold) -> some View {
        tint(Theme.Color.business)
            .environment(\.calendar, hold.calendar)
            .environment(\.timeZone, hold.calendar.timeZone)
    }
}
