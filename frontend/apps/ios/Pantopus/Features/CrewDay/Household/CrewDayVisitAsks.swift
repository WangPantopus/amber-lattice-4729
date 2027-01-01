//
//  CrewDayVisitAsks.swift
//  Pantopus
//
//  A household asks its crew for another day. It names days: nothing here is called open, since a crew's phone jobs aren't on
//  Pantopus. Its visit stays until both have said yes, and what happens to its card stands beside the button.
//

import SwiftUI

struct CrewDayAnotherDaySheet: View {
    struct Wish: Identifiable {
        let id = UUID()
        var date: Date?
        var part = "any"
    }

    let visit: CrewDayVisitDTO
    let may: CrewDayCanAskDateDTO
    let model: CrewDayVisitModel
    @State private var wishes = [Wish()]
    @State private var note = ""
    @State private var pressed = false
    private static let most = 3
    private static let parts = [("morning", "Morning"), ("afternoon", "Afternoon"), ("any", "Any time")]

    private var range: ClosedRange<Date> {
        let first = CrewDayClock.date(may.firstDate) ?? CrewDayClock.fromToday(1)
        return first...max(first, CrewDayClock.date(may.lastDate) ?? CrewDayClock.fromToday(21))
    }

    private var named: [CrewDayWishBody.Day] {
        wishes.compactMap { wish in wish.date.map { .init(date: CrewDayClock.day($0), part: wish.part) } }
    }

    var body: some View {
        CrewDaySheet(
            title: "Ask for another day",
            line: "Your visit stays as it is until \(visit.day.crew?.name ?? "the crew") agrees to a day you name here. "
                + "No answer changes nothing. You can ask until \(may.untilText).",
            holdsWork: !named.isEmpty || !note.isEmpty,
            isBusy: model.busy != nil,
            detents: [.large],
            onClose: model.close
        ) {
            if let days = may.daysText, !days.isEmpty {
                CrewDayQuietLine(icon: .info, text: "The crew comes \([days, may.hoursText].compactMap { $0 }.joined(separator: ", ")).")
            }
            ForEach($wishes) { $wish in
                VStack(alignment: .leading, spacing: Spacing.s2) {
                    CrewDayDateBox(
                        label: label(of: wish),
                        date: $wish.date,
                        range: range,
                        hint: may.otherHours(on: wish.date).map { "The crew comes \($0) that day." },
                        problem: pressed && wish.date == nil ? "Pick a day." : nil,
                        identifier: "crewDay.askDate.date"
                    )
                    CrewDayPills(choices: Self.parts.map { ($0.0, $0.1) }, isOn: { wish.part == $0 }, pick: { wish.part = $0 })
                    if wishes.count > 1 {
                        CrewDayQuietButton(title: "Take out this day") { wishes.removeAll { $0.id == wish.id } }
                    }
                }
            }
            if wishes.count < Self.most, named.count == wishes.count {
                CrewDayIconButton(title: "Add another day that works", icon: .plus) { wishes.append(Wish()) }
                    .accessibilityIdentifier("crewDay.askDate.add")
            }
            CrewDayTextBox(
                label: "A short note (optional)",
                text: $note,
                hint: "The crew reads it.",
                limit: 300,
                lines: 2...5,
                identifier: "crewDay.askDate.note"
            )
        } dock: {
            // While the crew's own date waits for a yes, those terms are for that one.
            let terms = visit.canAskDate == nil ? nil : visit.yes?.date
            CrewDayDateTerms(text: terms?.text ?? may.cardText, model: model) {
                PrimaryButton(
                    title: wishes.count > 1 ? "Ask for one of these days" : "Ask for this day",
                    isLoading: model.busy == "ask_date"
                ) {
                    pressed = true
                    guard named.count == wishes.count else { return }
                    await model.run(
                        "ask_date",
                        CrewDayEndpoints.askDate(visit: visit.id, .init(named, note: note, shown: may, terms: terms)),
                        done: "Asked. Your visit stays until they agree."
                    )
                }
                .accessibilityIdentifier("crewDay.askDate.send")
            }
        }
    }

    private func label(of wish: Wish) -> String {
        guard wishes.count > 1, let index = wishes.firstIndex(where: { $0.id == wish.id }) else { return "Which day?" }
        return "Day \(index + 1)"
    }
}

/// What a yes to a date does to the card, right above its button. Where the terms are old by now and couldn't be read anew there
/// is no yes to them, only another look.
struct CrewDayDateTerms<Press: View>: View {
    let text: String?
    let model: CrewDayVisitModel
    @ViewBuilder let button: () -> Press

    var body: some View {
        CrewDayProblemNote(text: model.problem)
        if model.termsAreOld {
            PrimaryButton(title: "Check again", isLoading: model.busy == "check") { await model.readTermsAnew() }
                .accessibilityIdentifier("crewDay.terms.again")
        } else {
            if let text, !text.isEmpty { CrewDayQuietLine(icon: .creditCard, text: text) }
            button()
        }
    }
}

// MARK: - While the price is worked out

/// The house number is the household's to show while a price is worked out; it starts hidden.
struct CrewDaySharing: View {
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel

    var body: some View {
        CrewDayChoice(
            title: "Share my address for this price",
            detail: visit.addressShared
                ? "The crew sees your house number until you reserve or close this request."
                : "Off. The crew sees your street, not your house number.",
            isBox: true,
            isOn: visit.addressShared
        ) {
            Task { await model.run("share", CrewDayEndpoints.shareAddress(visit: visit.id, isOn: !visit.addressShared)) }
        }
        .disabled(model.busy != nil)
        .accessibilityIdentifier("crewDay.shareAddress")
    }
}

struct CrewDayPricePhotos: View {
    let tray: CrewDayPhotoTray
    let model: CrewDayVisitModel

    var body: some View {
        CrewDayPanel(title: "Photos for your price", identifier: "crewDay.pricePhotos") {
            CrewDayWords(text: "Optional. They help the crew price your home. Only the crew and Pantopus see them.", isQuiet: true)
            CrewDayPhotoPicker(tray: tray) {
                Task { await model.run("photos", CrewDayEndpoints.photos(visit: model.id, paths: tray.paths)) }
            }
        }
    }
}

// MARK: - After a paid visit

extension CrewDayVisitDTO {
    /// A server that says there is nothing to remind of has no box; one from before it has the older switch.
    var offersReminder: Bool {
        status == "paid" && (reminder.now != nil || !reminder.isKnown)
    }
}

struct CrewDayRemind: View {
    let visit: CrewDayVisitDTO
    let model: CrewDayVisitModel
    @State private var problem: String?

    private var reminder: CrewDayReminderDTO? {
        visit.reminder.now
    }

    private var isOn: Bool {
        reminder?.on ?? visit.remindNextSeason
    }

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayChoice(
                title: "Remind me next season",
                detail: reminder?.text ?? "We ask first. Nothing is ever booked for you.",
                isBox: true,
                isOn: isOn
            ) { save(!isOn, reminder?.months) }
                .accessibilityIdentifier("crewDay.remind")
            if let reminder, reminder.on {
                VStack(spacing: Spacing.s2) {
                    ForEach(reminder.choices) { choice in
                        CrewDayChoice(title: choice.label, detail: choice.text, isOn: choice.months == reminder.months) {
                            if choice.months != reminder.months { save(true, choice.months) }
                        }
                        .accessibilityIdentifier("crewDay.remind.in")
                    }
                }
                .padding(.leading, Spacing.s4)
                .accessibilityElement(children: .contain)
                .accessibilityLabel("When should we remind you?")
            }
            CrewDayProblemNote(text: problem)
        }
        .disabled(model.busy != nil)
    }

    private func save(_ isOn: Bool, _ months: Int?) {
        problem = nil
        let endpoint = months.map { CrewDayEndpoints.remind(visit: visit.id, isOn: isOn, months: $0) }
            ?? CrewDayEndpoints.remind(visit: visit.id, isOn: isOn)
        Task {
            guard await !model.run("remind", endpoint) else { return }
            problem = "\(isOn ? "This wasn't kept." : "The reminder isn't stopped yet.") \(model.problem ?? "")"
            model.problem = nil
        }
    }
}

/// "Tell me when they're back": off until the household turns it on. What wasn't kept is said beside the box itself.
struct CrewDayHearAgain: View {
    let hear: CrewDayHearAgainDTO
    let model: CrewDayVisitModel
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayChoice(title: hear.title, detail: hear.text, isBox: true, isOn: hear.on) { Task { await turn(!hear.on) } }
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.hearAgain")
            CrewDayProblemNote(text: problem)
        }
    }

    private func turn(_ isOn: Bool) async {
        problem = nil
        let isKept = await model.run("hear", CrewDayEndpoints.hearAgain(visit: model.id, isOn: isOn))
        guard !isKept else { return }
        problem = "\(isOn ? "This wasn't kept." : "The messages aren't stopped yet.") \(model.problem ?? "")"
        model.problem = nil
    }
}
