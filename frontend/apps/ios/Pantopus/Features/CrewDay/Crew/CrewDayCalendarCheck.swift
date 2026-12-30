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
    /// Another group stands on the page than the one that was read: no yes and no no before it is read too.
    private(set) var hasChanged = false

    init(offerId: String) {
        self.offerId = offerId
    }

    func load() async {
        guard busy == nil else { return }
        do {
            let before = phase.value
            let check: CrewDayCalendarCheckDTO = try await APIClient.shared.request(CrewDayCrewEndpoints.calendar(offer: offerId))
            // An answer is on its way for the group that was read: this look comes too late to change it.
            guard busy == nil else { return }
            phase = .loaded(check)
            if check.offer.group == nil {
                hasChanged = false
            } else if let before, before.offer.group?.whatCounts != check.offer.group?.whatCounts {
                hasChanged = true
            }
        } catch is CancellationError {
            return
        } catch {
            phase = .after(error, showing: phase)
        }
    }

    /// Only for the group that stood there at the tap.
    func readsGroupAgain(_ read: [String]) {
        guard phase.value?.offer.group?.whatCounts == read else { return }
        hasChanged = false
        problem = nil
    }

    /// The crew's yes; answers the day it opened.
    func confirm(discoverable: Bool, group: CrewDayGroupDTO? = nil) async -> String? {
        guard busy == nil else { return nil }
        busy = "confirm"
        problem = nil
        do {
            let answer: CrewDayDetailAnswer = try await APIClient.shared.request(
                CrewDayCrewEndpoints.confirm(offer: offerId, CrewDayOfferYesBody(
                    discoverable: discoverable,
                    stops: group?.stops,
                    totalCents: group?.totalCents,
                    version: group?.version,
                    guarantee: group?.can?.guarantee == true ? true : nil
                ))
            )
            busy = nil
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return answer.crewDay.id
        } catch {
            busy = nil
            let changed = CrewDayErrors.code(error) == "GROUP_CHANGED"
            problem = changed ? nil : CrewDayErrors.message(error)
            // Nothing opened; what changed meanwhile shows under the reason.
            await load()
            if changed, phase.value?.offer.group != nil { hasChanged = true }
            return nil
        }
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
            ContentDetailTopBar(title: "Check your calendar", onBack: onBack, action: nil, scalesType: true)
            if let check = model.phase.value {
                CrewDayColumns(onRefresh: model.load) { sections(check) }
                if check.offer.can?.confirm == true || opens(check) || check.offer.group != nil { dock(check) }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "This offer isn't here any more") { await model.load() }
            }
        }
        .crewDayShowsPartsAtTop()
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

    @ViewBuilder
    private func sections(_ check: CrewDayCalendarCheckDTO) -> some View {
        let offer = check.offer
        if let group = offer.group {
            CrewDayGroupCard(group: group).id(CrewDayGroupCard.top).crewDaySection(.leading, 0)
        } else {
            CrewDayStateCard(
                tone: check.canConfirm || offer.waitsForPantopus ? "info" : "warn",
                title: offer.title ?? "They chose you",
                words: offer.text ?? "The day isn't open and nobody is booked."
            )
            .crewDaySection(.leading, 0)
        }
        if let reserved = offer.reserved.text, !reserved.isEmpty {
            CrewDayQuietLine(icon: .users, text: "\(reserved).")
                .frame(maxWidth: .infinity, alignment: .leading)
                .crewDaySection(.leading, 0)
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
            // While it waits for Pantopus the card above says the same.
            if check.text != offer.text {
                CrewDayQuietLine(icon: check.canConfirm ? .checkCircle : .alertCircle, text: check.text)
            }
        }
        .crewDaySection(.leading, 1)
        CrewDayPanel(title: "What you offered") {
            CrewDayRows(rows: rows(of: offer))
        }
        .crewDaySection(.trailing, 2)
        if check.canConfirm, offer.group == nil {
            CrewDayChoice(
                title: "Also show it to people nearby on Pantopus",
                detail: "The homes that asked hear about it either way.",
                isBox: true,
                isOn: isDiscoverable
            ) { isDiscoverable.toggle() }
                .crewDaySection(.trailing, 3)
        }
        CrewDayQuietLine(
            icon: .info,
            text: offer.reserved.isPossible ? "Opening the day closes your other offers for these hours."
                : "Opening the day books nobody: each home checks its own price. It closes your other offers for these hours."
        )
        .crewDaySection(.trailing, 4)
    }

    /// A crew that was chosen and is free, or one whose shared offer runs and has no job in its way.
    private func opens(_ check: CrewDayCalendarCheckDTO) -> Bool {
        check.canConfirm || (check.offer.canOpen && check.clash == nil)
    }

    /// A yes to the group that is on the page, or to coming although too few are left.
    @ViewBuilder
    private func groupButtons(_ group: CrewDayGroupDTO) -> some View {
        if group.can?.accept == true || group.can?.guarantee == true {
            CrewDayWords(
                text: "Saying yes opens the day with these homes on it. Their cards are held 24 to 48 hours before.",
                isQuiet: true
            )
            PrimaryButton(
                title: group.can?.accept == true ? "Yes, I come" : "Come for \(CrewDayCount.homes(group.stops))",
                isLoading: model.busy == "confirm",
                isEnabled: model.busy == nil
            ) {
                guard let dayId = await model.confirm(discoverable: false, group: group) else { return }
                open(.replacing(.crewDay(businessId: businessId, dayId: dayId)))
            }
            .accessibilityIdentifier("crewDay.group.accept")
        }
        if group.can?.decline == true {
            GhostButton(title: group.state == "short" ? "Let it go" : "I can't come", isEnabled: model.busy == nil) { isDeclining = true }
                .accessibilityIdentifier("crewDay.calendarCheck.decline")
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
            if opens(check), check.offer.can?.confirm != true {
                CrewDayWords(
                    // Where the calendar card says so already, once is enough.
                    text: (check.text.contains("phone jobs") ? "" : "Check your phone jobs too. ") + (check.offer.reserved.isPossible
                        ? "Homes that reserved this day are on it at once. Homes that only said it works hear it now, and confirm for "
                        + "themselves."
                        : "Opening it books nobody: homes that said yes hear it now, and each one confirms the work and the total for "
                        + "itself."),
                    isQuiet: true
                )
            }
            CrewDayProblemNote(text: model.problem)
            if let group = check.offer.group {
                if model.hasChanged { CrewDayGroupReadAgain(group: group) { model.readsGroupAgain($0) } } else { groupButtons(group) }
            } else if opens(check) {
                PrimaryButton(
                    title: check.offer.can?.confirm == true ? "We're free. Open the day" : "Open this day",
                    isLoading: model.busy == "confirm",
                    isEnabled: model.busy == nil
                ) {
                    guard let dayId = await model.confirm(discoverable: isDiscoverable) else { return }
                    open(.replacing(.crewDay(businessId: businessId, dayId: dayId)))
                }
                .accessibilityIdentifier("crewDay.calendarCheck.confirm")
                // Where nobody chose this crew there is nobody to say no to: it takes its offer back instead.
                if check.offer.can?.decline == true {
                    GhostButton(title: "We can't do it", isEnabled: model.busy == nil) { isDeclining = true }
                        .accessibilityIdentifier("crewDay.calendarCheck.decline")
                }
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
