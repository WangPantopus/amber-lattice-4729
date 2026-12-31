//
//  CrewDayCalendarCheck.swift
//  Pantopus
//
//  A street chose this crew's offer. Nothing is open and nobody is booked: the crew looks at its calendar, its phone jobs
//  too, and only its yes opens the day.
//

import SwiftUI

@Observable
@MainActor
final class CrewDayCalendarCheckModel {
    let offerId: String
    private(set) var phase = CrewDayPhase<CrewDayCalendarCheckDTO>.loading
    private(set) var busy: String?
    var problem: String?
    /// Not a fault: the crew's yes was heard, and Pantopus looks for somebody on duty that day.
    private(set) var heard: String?

    init(offerId: String) {
        self.offerId = offerId
    }

    func load() async {
        guard busy == nil else { return }
        do {
            phase = try await .loaded(APIClient.shared.request(CrewDayCrewEndpoints.calendar(offer: offerId)))
        } catch is CancellationError {
            return
        } catch {
            phase = .after(error, showing: phase)
        }
    }

    func refresh() async {
        problem = nil
        heard = nil
        await load()
    }

    /// The crew's yes; answers the day it opened.
    func confirm(discoverable: Bool) async -> String? {
        guard busy == nil else { return nil }
        busy = "confirm"
        problem = nil
        heard = nil
        do {
            let answer: CrewDayDetailAnswer = try await APIClient.shared.request(
                CrewDayCrewEndpoints.confirm(offer: offerId, discoverable: discoverable)
            )
            busy = nil
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return answer.crewDay.id
        } catch {
            busy = nil
            let said = CrewDayErrors.message(error)
            if CrewDayErrors.code(error) == "NEEDS_DUTY" { heard = said } else { problem = said }
            // Nothing opened; what changed meanwhile shows under the reason.
            await load()
            return nil
        }
    }

    /// Before anybody chose it, or once they changed their mind.
    func withdraw() async {
        guard busy == nil else { return }
        busy = "withdraw"
        problem = nil
        do {
            _ = try await APIClient.shared.request(CrewDayCrewEndpoints.withdraw(offer: offerId), as: CrewDayProposalAnswer.self)
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            problem = CrewDayErrors.message(error)
        }
        busy = nil
        await load()
    }

    func decline(note: String) async -> Bool {
        guard busy == nil else { return false }
        busy = "decline"
        problem = nil
        defer { busy = nil }
        do {
            _ = try await APIClient.shared.request(
                CrewDayCrewEndpoints.decline(offer: offerId, note: note), as: CrewDayProposalAnswer.self
            )
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return true
        } catch {
            problem = CrewDayErrors.message(error)
            return false
        }
    }
}

struct CrewDayCalendarCheckView: View {
    @State private var model: CrewDayCalendarCheckModel
    @State private var isDiscoverable = false
    @State private var isDeclining = false
    private let businessId: String
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen

    init(businessId: String, offerId: String, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDayCalendarCheckModel(offerId: offerId))
        self.businessId = businessId
        self.onBack = onBack
        self.open = open
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: isAnswering ? "Check your calendar" : "Your offer", onBack: onBack, action: nil, scalesType: true)
            if let check = model.phase.value {
                CrewDayColumns(onRefresh: model.refresh) { sections(check) }
                if hasSteps(check.offer) { dock(check) }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "This offer isn't here any more") { await model.load() }
            }
        }
        .readsAgain(every: .seconds(60)) { await model.load() }
        .sheet(isPresented: $isDeclining) {
            CrewDayOfferDeclineSheet(model: model) { isDeclining = false } onDone: {
                isDeclining = false
                onBack()
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.calendarCheck")
    }

    /// Somebody chose it, and the crew has to say whether it is free.
    private var isAnswering: Bool {
        model.phase.value.map { $0.offer.status == "chosen" } ?? true
    }

    /// It runs on a street that shares its offers: nobody chooses this crew, it opens its day by itself.
    private var isPooled: Bool {
        guard let offer = model.phase.value?.offer else { return false }
        return offer.isPooled && offer.status == "pending"
    }

    /// While it waits for Pantopus there is no yes yet, but there is a no. And once a home takes its choice back, the offer can be too.
    private func hasSteps(_ offer: CrewDayProposalDTO) -> Bool {
        offer.can?.confirm == true || offer.can?.decline == true || offer.can?.withdraw == true
    }

    @ViewBuilder
    private func sections(_ check: CrewDayCalendarCheckDTO) -> some View {
        let offer = check.offer
        if isPooled {
            CrewDayPooledState(check: check).crewDaySection(.leading, 0)
        } else {
            CrewDayStateCard(
                tone: offer.status == "chosen" && !check.canConfirm && !offer.waitsForPantopus ? "warn" : "info",
                title: offer.title ?? "They chose you",
                words: offer.text ?? "The day isn't open and nobody is booked."
            )
            .crewDaySection(.leading, 0)
        }
        // An offer that ended under the tap has no foot any more, and why nothing happened still has to be read.
        if !hasSteps(offer), model.problem != nil || model.heard != nil {
            answered.frame(maxWidth: .infinity, alignment: .leading).crewDaySection(.leading, 0)
        }
        // A yes whose answer was lost on the way: the day is there all the same.
        if let dayId = offer.crewDayId {
            PrimaryButton(title: "Open your Crew Day") { open(.replacing(.crewDay(businessId: businessId, dayId: dayId))) }
                .accessibilityIdentifier("crewDay.calendarCheck.day")
                .crewDaySection(.leading, 0)
        }
        CrewDayPanel(title: "\(offer.dateText), \(offer.windowText)", identifier: "crewDay.calendarCheck.jobs") {
            if check.jobs.isEmpty {
                CrewDayWords(text: "No other job on your Pantopus calendar that day.")
            } else {
                CrewDayRows(rows: check.jobs.map { .init(label: $0.what, value: $0.timeText) })
            }
            // While it waits for Pantopus the card above says the same; so it does where a shared offer can't be opened.
            if check.text != offer.text, !isPooled || check.clash != nil || check.text != offer.openText {
                CrewDayQuietLine(icon: check.canConfirm ? .checkCircle : .alertCircle, text: check.text)
            }
        }
        .crewDaySection(.leading, 1)
        CrewDayPanel(title: "What you offered") {
            CrewDayRows(rows: rows(of: offer))
        }
        .crewDaySection(.trailing, 2)
        if check.canConfirm {
            CrewDayChoice(
                title: "Also show it to people nearby on Pantopus",
                detail: "The homes that asked hear about it either way.",
                isBox: true,
                isOn: isDiscoverable
            ) { isDiscoverable.toggle() }
                .crewDaySection(.trailing, 3)
        }
        if offer.status == "chosen" {
            CrewDayQuietLine(
                icon: .info,
                text: "Opening the day books nobody: each home checks its own price. It closes your other offers for these hours."
            )
            .crewDaySection(.trailing, 4)
        }
    }

    private func rows(of offer: CrewDayProposalDTO) -> [CrewDayRows.Row] {
        var rows: [CrewDayRows.Row] = []
        for price in offer.priceOptions + offer.addOns {
            rows.append(.init(label: price.label, value: price.priceCents.map(CrewDayMoney.text) ?? "Private quote"))
        }
        rows.append(.init(label: "Homes", value: offer.needsText))
        return rows
    }

    private func dock(_ check: CrewDayCalendarCheckDTO) -> some View {
        CrewDayDock {
            answered
            if isPooled { pooledSteps(check) } else if check.offer.can?.withdraw == true {
                GhostButton(title: "Take it back", isLoading: model.busy == "withdraw", isEnabled: model.busy == nil) {
                    await model.withdraw()
                }
                .accessibilityIdentifier("crewDay.calendarCheck.withdraw")
            } else if check.canConfirm {
                PrimaryButton(
                    title: "We're free. Open the day",
                    isLoading: model.busy == "confirm",
                    isEnabled: model.busy == nil
                ) {
                    await opens()
                }
                .accessibilityIdentifier("crewDay.calendarCheck.confirm")
                GhostButton(title: "We can't do it", isEnabled: model.busy == nil) { isDeclining = true }
                    .accessibilityIdentifier("crewDay.calendarCheck.decline")
            } else if check.offer.waitsForPantopus {
                // Nothing is asked of the crew yet, so no is there but isn't what stands out.
                GhostButton(title: "We can't do it", isEnabled: model.busy == nil) { isDeclining = true }
                    .accessibilityIdentifier("crewDay.calendarCheck.decline")
            } else {
                PrimaryButton(title: "We can't do it", isEnabled: model.busy == nil) { isDeclining = true }
                    .accessibilityIdentifier("crewDay.calendarCheck.decline")
            }
        }
    }

    /// What became of the last tap.
    @ViewBuilder private var answered: some View {
        if let heard = model.heard {
            CrewDayStateCard(tone: "info", title: "Pantopus looks for somebody on duty", words: heard)
                .accessibilityIdentifier("crewDay.calendarCheck.heard")
        }
        CrewDayProblemNote(text: model.problem)
    }

    /// Opening and taking back stand side by side here: nobody waits for this crew's answer.
    @ViewBuilder
    private func pooledSteps(_ check: CrewDayCalendarCheckDTO) -> some View {
        if check.canConfirm {
            CrewDayWords(text: CrewDayPooledWords.opening, isQuiet: true)
            if check.offer.isEnough {
                PrimaryButton(title: "Open this day", isLoading: model.busy == "confirm", isEnabled: model.busy == nil) { await opens() }
                    .accessibilityIdentifier("crewDay.calendarCheck.confirm")
            } else {
                GhostButton(title: "Open this day", isLoading: model.busy == "confirm", isEnabled: model.busy == nil) { await opens() }
                    .accessibilityIdentifier("crewDay.calendarCheck.confirm")
            }
        }
        if check.offer.can?.withdraw == true {
            CrewDayTakeBackButton(asksFirst: true, isBusy: model.busy == "withdraw") { Task { await model.withdraw() } }
                .disabled(model.busy != nil)
                .accessibilityIdentifier("crewDay.calendarCheck.withdraw")
        }
    }

    private func opens() async {
        guard let dayId = await model.confirm(discoverable: isDiscoverable) else { return }
        open(.replacing(.crewDay(businessId: businessId, dayId: dayId)))
    }
}

private struct CrewDayOfferDeclineSheet: View {
    let model: CrewDayCalendarCheckModel
    let onClose: @MainActor () -> Void
    let onDone: @MainActor () -> Void
    @State private var note = ""

    var body: some View {
        CrewDaySheet(
            title: "Tell them you can't come",
            line: "They can look at other offers right away. Nobody was booked.",
            holdsWork: !note.isEmpty,
            isBusy: model.busy != nil,
            onClose: onClose
        ) {
            CrewDayTextBox(
                label: "A short note (optional)",
                text: $note,
                placeholder: "We got a big job that week.",
                hint: "The homes read this.",
                limit: 300,
                lines: 2...5,
                identifier: "crewDay.calendarCheck.note"
            )
            CrewDayProblemNote(text: model.problem)
            PrimaryButton(title: "Send", isLoading: model.busy == "decline") {
                if await model.decline(note: note.trimmingCharacters(in: .whitespacesAndNewlines)) { onDone() }
            }
            .accessibilityIdentifier("crewDay.calendarCheck.send")
        }
    }
}
