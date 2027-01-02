//
//  CrewDayCaseSheets.swift
//  Pantopus
//
//  The crew's answer to a report: come back and finish it, offer a lower price, or explain with photos. The household
//  decides on each; a price needs the right to set prices.
//

import SwiftUI

/// What the crew can do about a report now.
enum CrewDayCaseStep: String, Hashable, CaseIterable {
    case finish, lowerPrice = "lower_price", explain, returned, appeal

    var title: String {
        switch self {
        case .finish: "Offer to finish it"
        case .lowerPrice: "Offer a lower price"
        case .explain: "Explain with photos"
        case .returned: "Send the new photos"
        case .appeal: "I don't agree with this decision"
        }
    }

    var icon: PantopusIcon {
        switch self {
        case .finish: .calendar
        case .lowerPrice: .dollarSign
        case .explain: .image
        case .returned: .camera
        case .appeal: .messageCircle
        }
    }

    /// After a stop a lower price is one for the part that was done.
    func title(isPart: Bool) -> String {
        self == .lowerPrice && isPart ? "Offer a price for what was done" : title
    }

    /// `isReported`: the work was reported done. Before that another time is offered, not a visit to finish it, unless the
    /// server says so itself.
    static func offered(_ can: CrewDayProblemDTO.Can?, isReported: Bool) -> [CrewDayCaseStep] {
        guard let can else { return [] }
        return allCases.filter { step in
            switch step {
            case .finish: can.finish ?? (can.propose && isReported)
            case .explain: can.propose
            case .lowerPrice: can.lowerPrice
            case .returned: can.finishDone
            case .appeal: can.appeal
            }
        }
    }
}

struct CrewDayCaseSheet: View {
    let step: CrewDayCaseStep
    let page: CrewDayHomePageDTO
    let model: CrewDayHomeModel
    @State private var text = ""
    @State private var cents: Int?
    @State private var date: Date?
    @State private var from: Date
    @State private var until: Date
    /// The hours the form filled in last: as long as they stand, nobody chose any.
    @State private var given: [String]
    @State private var tray: CrewDayPhotoTray
    @State private var pressed = false

    init(step: CrewDayCaseStep, page: CrewDayHomePageDTO, model: CrewDayHomeModel) {
        self.step = step
        self.page = page
        self.model = model
        let days = page.home.problem?.returnDays
        _from = State(initialValue: CrewDayClock.time(days?.windowStart ?? page.day.windowStart))
        _until = State(initialValue: CrewDayClock.time(days?.windowEnd ?? page.day.windowEnd))
        _given = State(initialValue: [days?.windowStart ?? page.day.windowStart, days?.windowEnd ?? page.day.windowEnd]
            .map { String($0.prefix(5)) })
        _tray = State(initialValue: CrewDayPhotoTray(place: .answer(homeId: page.id), most: step == .returned ? 8 : 4) {
            await model.heardNo($0)
        })
    }

    private var words: String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var key: String {
        "case_\(step.rawValue)"
    }

    /// Stopped work is never charged in full.
    private var isPart: Bool {
        page.home.stop != nil
    }

    private var title: String {
        step.title(isPart: isPart)
    }

    private var missing: String? {
        if step == .finish, date == nil { return "Pick when you can come." }
        if step == .lowerPrice {
            guard let cents else { return "Enter what they'd pay in all." }
            if let agreed, isPart ? cents >= agreed : cents > agreed {
                return "It \(isPart ? "has to be less than" : "can't be more than") \(CrewDayMoney.text(agreed))."
            }
        }
        if step == .returned, tray.paths.isEmpty { return "Add at least one photo of the finished work." }
        return words.isEmpty ? "Write a short note." : nil
    }

    var body: some View {
        if step == .appeal {
            CrewDayAppealSheet(isBusy: model.busy != nil, problem: model.problem, onClose: model.close) { note in
                await model.run(key, CrewDayCrewEndpoints.appeal(home: page.id, note: note), done: "Sent. Support looks at it again.")
            }
            .environment(\.mainButtonKind, .business)
        } else {
            offer
        }
    }

    private var offer: some View {
        CrewDaySheet(
            title: title,
            line: page.home.shownName,
            holdsWork: !words.isEmpty || cents != nil || date != nil || !tray.isEmpty,
            isBusy: model.busy != nil || tray.isMoving,
            detents: [.large],
            onClose: model.close
        ) {
            if step == .finish { when }
            if step == .lowerPrice { price }
            CrewDayField(label: step == .returned ? "Photos of the finished work" : "Photos (optional)", isGroup: true) {
                CrewDayPhotoPicker(tray: tray)
            }
            CrewDayTextBox(
                label: "Note",
                text: $text,
                hint: "Write a short note. The household and Pantopus support see this.",
                problem: pressed && words.isEmpty ? "Write a short note." : nil,
                limit: 1000,
                lines: 3...8,
                identifier: "crewDay.step.text"
            )
        } dock: {
            CrewDayProblemNote(text: model.problem ?? (pressed ? missing : nil))
            PrimaryButton(
                title: step == .returned ? "Send the photos" : step == .explain ? "Send photos and note" : "Send this offer",
                isLoading: model.busy == key,
                isEnabled: !tray.isBusy
            ) { await send() }
                .accessibilityIdentifier("crewDay.step.send")
        }
        .environment(\.mainButtonKind, .business)
    }

    /// The days to come back on: the server's, else three weeks from today.
    private var range: ClosedRange<Date> {
        guard let days = page.home.problem?.returnDays, let first = CrewDayClock.date(days.first), let last = CrewDayClock.date(days.until),
              first <= last else { return CrewDayClock.fromToday(0)...CrewDayClock.fromToday(21) }
        return first...last
    }

    /// What the server says about the day that was picked.
    private var picked: CrewDayProblemDTO.ReturnDays.Day? {
        date.map(CrewDayClock.day(_:)).flatMap { day in page.home.problem?.returnDays?.dates.first { $0.date == day } }
    }

    /// Hours nobody chose follow the day.
    private func keepToDay() {
        guard let picked, [CrewDayClock.hour(from), CrewDayClock.hour(until)] == given else { return }
        from = CrewDayClock.time(picked.windowStart)
        until = CrewDayClock.time(picked.windowEnd)
        given = [CrewDayClock.hour(from), CrewDayClock.hour(until)]
    }

    @ViewBuilder private var when: some View {
        CrewDayDateBox(
            label: "When can you come?",
            date: $date,
            range: range,
            hint: picked.map { $0.atOnce ? $0.hoursText : "\($0.hoursText). Pantopus is asked first." },
            problem: pressed && date == nil ? "Pick when you can come." : nil,
            identifier: "crewDay.case.date"
        )
        .onChange(of: date) { _, _ in keepToDay() }
        // Why a day or time was refused no longer holds once another one is picked.
        .onChange(of: [date, from, until]) { _, _ in model.problem = nil }
        CrewDayBeside(spacing: Spacing.s3, alignment: .top) {
            CrewDayTimeBox(label: "From", time: $from)
            CrewDayTimeBox(label: "Until", time: $until)
        }
        if let text = page.home.problem?.returnDays?.text { CrewDayQuietLine(icon: .calendar, text: text) }
        CrewDayQuietLine(icon: .info, text: "No extra pay. They get new photos and time to look again.")
    }

    /// What they pay now. An older server doesn't say it: once paid some of it may have gone back, so then nothing is named.
    private var agreed: Int? {
        page.home.paysNowCents ?? (page.home.status == "paid" ? nil : page.home.priceCents)
    }

    @ViewBuilder private var price: some View {
        CrewDayDollarBox(
            label: "What they'd pay in all, tax included",
            cents: $cents,
            hint: agreed.map {
                isPart ? "Less than \(CrewDayMoney.text($0)), down to $0." : "Agreed: \(CrewDayMoney.text($0)). From that down to $0."
            },
            takesZero: true,
            identifier: "crewDay.case.total"
        )
        if let cents, let agreed, isPart ? cents < agreed : cents <= agreed {
            CrewDayPanel {
                CrewDayRows(rows: [
                    .init(label: "Agreed total", value: CrewDayMoney.text(agreed)),
                    .init(label: "Taken off", value: CrewDayMoney.text(agreed - cents)),
                    .init(label: "They'd pay", value: CrewDayMoney.text(cents), isStrong: true)
                ])
            }
        }
        CrewDayQuietLine(icon: .info, text: "Nothing changes until they agree.")
    }

    private func send() async {
        pressed = true
        guard missing == nil else { return }
        if step == .returned {
            let endpoint = CrewDayCrewEndpoints.problemDone(home: page.id, note: words, photoPaths: tray.paths)
            await model.run(key, endpoint, done: "Sent. They look at it again.")
            return
        }
        var body = CrewDayProblemAnswerBody(kind: step.rawValue, note: words, photoPaths: tray.paths)
        if step == .finish, let date {
            body.date = CrewDayClock.day(date)
            body.windowStart = CrewDayClock.hour(from)
            body.windowEnd = CrewDayClock.hour(until)
        }
        if step == .lowerPrice { body.totalCents = cents }
        await model.run(key, CrewDayCrewEndpoints.answerProblem(home: page.id, body)) { answer in
            answer.home.problem?.offer?.status == "checking"
                ? "Sent. Pantopus makes sure somebody is on duty then, and only then the household is asked."
                : "Sent. The household decides."
        }
    }
}
