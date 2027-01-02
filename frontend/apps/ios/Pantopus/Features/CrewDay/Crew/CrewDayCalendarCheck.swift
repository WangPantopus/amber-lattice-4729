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
    private let businessId: String
    /// The crew's teams, where there are several, and the one picked here when it isn't the offered one.
    private(set) var teams: [CrewDayTeamsDTO.Team] = []
    var picked: String?
    private let reader = CrewDayReports.shared.asked
    /// A later read or a step makes an earlier read's answer worthless.
    private var readNumber = 0
    /// A step was refused. The next read says what may still be here, and without an answer nothing stays.
    private var isDoubted = false
    private(set) var phase = CrewDayPhase<CrewDayCalendarCheckDTO>.loading
    private(set) var busy: String?
    let calendarReview = CrewDayCalendarReview()
    var problem: String?
    /// Not a fault: the crew's yes was heard, and Pantopus looks for somebody on duty that day.
    private(set) var heard: String?
    /// Another group stands on the page than the one that was read: no yes before it is read too.
    private(set) var hasChanged = false

    init(businessId: String, offerId: String) {
        self.businessId = businessId
        self.offerId = offerId
    }

    /// Another team than the one offered, to say with the yes; nil where the offered one goes.
    var otherTeam: String? {
        picked == phase.value?.offer.teamId ? nil : picked
    }

    private var isCurrent: Bool {
        let now = CrewDayReports.shared.asked
        return reader.account != nil && now.account == reader.account && now.session == reader.session
    }

    /// Somebody else signed in, or this offer isn't the reader's any more: nothing read or picked before stays.
    func forget() {
        readNumber += 1
        calendarReview.answer(false)
        phase = .gone
        teams = []
        picked = nil
        problem = nil
        heard = nil
        hasChanged = false
    }

    func load() async {
        guard busy == nil else { return }
        guard isCurrent else { return forget() }
        readNumber += 1
        let number = readNumber
        do {
            let before = phase.value?.offer.group
            let check = try await readOffer()
            guard number == readNumber else { return }
            isDoubted = false
            phase = .loaded(check)
            if check.offer.group == nil {
                hasChanged = false
            } else if let before, before.whatCounts != check.offer.group?.whatCounts {
                hasChanged = true
            }
            await readTeams(number)
        } catch {
            guard number == readNumber, isDoubted || !(error is CancellationError) else { return }
            if CrewDayErrors.deniesAccess(error) { forget() }
            phase = .after(error, showing: isDoubted ? .loading : phase)
        }
    }

    private func readOffer() async throws -> CrewDayCalendarCheckDTO {
        try await APIClient.shared.request(CrewDayCrewEndpoints.calendar(offer: offerId), expectedSessionGeneration: reader.session)
    }

    private func readTeams(_ number: Int) async {
        do {
            let page: CrewDayTeamsDTO = try await APIClient.shared.request(
                CrewDayTeamEndpoints.teams(businessId: businessId), expectedSessionGeneration: reader.session
            )
            guard number == readNumber else { return }
            teams = page.on && page.teams.count > 1 ? page.teams : []
        } catch {
            // Refused (an older server): no teams here. No answer: they stay as they were, and are asked again with the next read.
            guard number == readNumber, (error as? APIError)?.isPlainNo == true else { return }
            teams = []
        }
        if let picked, !teams.contains(where: { $0.id == picked }) { self.picked = nil }
    }

    /// The crew agreed about its calendar for the offer and the team on this page, and for nothing that changed meanwhile.
    private func stillStands(_ check: CrewDayCalendarCheckDTO, team: String?) async throws -> Bool {
        guard try await readOffer() == check, isCurrent, team == picked else {
            throw CrewDayNotStarted(words: "The offer changed. Check the latest details before you decide. Nothing was opened.")
        }
        return true
    }

    /// The offer as an answer to the crew's yes brought it. Nil: what became of that one is read.
    func take(_ offer: CrewDayProposalDTO?) async -> CrewDayProposalDTO? {
        if let offer, isCurrent, var check = phase.value {
            readNumber += 1
            check.offer = offer
            phase = .loaded(check)
        }
        await load()
        return phase.value?.offer
    }

    func refresh() async {
        problem = nil
        heard = nil
        await load()
    }

    /// Only for the group that stood there at the tap.
    func readsGroupAgain(_ read: [String]) {
        guard phase.value?.offer.group?.whatCounts == read else { return }
        hasChanged = false
        problem = nil
    }

    /// The crew's yes; answers the day it opened. With a group it is a yes to the homes it read, in the team that was offered.
    func confirm(discoverable: Bool, group: CrewDayGroupDTO? = nil) async -> String? {
        guard busy == nil, isCurrent, let check = phase.value else { return nil }
        let team = picked
        readNumber += 1
        busy = "confirm"
        problem = nil
        heard = nil
        do {
            let answer: CrewDayDetailAnswer = try await calendarReview.request(
                CrewDayCrewEndpoints.confirm(
                    offer: offerId, discoverable: discoverable, teamId: group == nil ? otherTeam : nil, group: group
                )
            ) { try await self.stillStands(check, team: team) }
            busy = nil
            guard isCurrent else { return nil }
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return answer.crewDay.id
        } catch {
            busy = nil
            if CrewDayErrors.deniesAccess(error) || !isCurrent {
                forget()
                return nil
            }
            let said = CrewDayErrors.message(error)
            let changed = CrewDayErrors.code(error) == "GROUP_CHANGED"
            if CrewDayErrors.code(error) == "NEEDS_DUTY" { heard = said } else if !changed { problem = said }
            // Nothing opened; what changed meanwhile shows under the reason.
            await load()
            if changed, phase.value?.offer.group != nil { hasChanged = true }
            return nil
        }
    }

    /// Before anybody chose it, or once they changed their mind.
    func withdraw() async {
        guard busy == nil, isCurrent else { return }
        readNumber += 1
        busy = "withdraw"
        problem = nil
        do {
            let _: CrewDayProposalAnswer = try await APIClient.shared.request(
                CrewDayCrewEndpoints.withdraw(offer: offerId), expectedSessionGeneration: reader.session
            )
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            problem = CrewDayErrors.message(error)
            if CrewDayErrors.deniesAccess(error) { isDoubted = true }
        }
        busy = nil
        await load()
    }

    func decline(note: String) async -> Bool {
        guard busy == nil, isCurrent else { return false }
        readNumber += 1
        busy = "decline"
        problem = nil
        do {
            let _: CrewDayProposalAnswer = try await APIClient.shared.request(
                CrewDayCrewEndpoints.decline(offer: offerId, note: note), expectedSessionGeneration: reader.session
            )
            busy = nil
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return true
        } catch {
            busy = nil
            problem = CrewDayErrors.message(error)
            if CrewDayErrors.deniesAccess(error) { isDoubted = true }
            let isLost = CrewDayErrors.leavesOpen(error)
            if isDoubted || isLost { await load() }
            // It arrived, and only its answer was lost.
            guard isLost, let offer = phase.value?.offer, offer.can?.decline != true, offer.group?.can?.decline != true else {
                return false
            }
            problem = nil
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return true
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
        _model = State(initialValue: CrewDayCalendarCheckModel(businessId: businessId, offerId: offerId))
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
        .crewDayShowsPartsAtTop()
        .readsAgain(every: .seconds(60)) { await model.load() }
        .onChange(of: AuthManager.shared.requestSessionGeneration) { _, _ in
            isDeclining = false
            model.forget()
        }
        .onChange(of: model.phase.isRefused) { _, refused in if refused { isDeclining = false } }
        .sheet(isPresented: $isDeclining) {
            CrewDayOfferDeclineSheet(model: model) { isDeclining = false } onDone: {
                isDeclining = false
                onBack()
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.calendarCheck")
        .calendarReview(model.calendarReview)
    }

    /// Somebody chose it, and the crew has to say whether it is free.
    private var isAnswering: Bool {
        model.phase.value.map { $0.offer.status == "chosen" } ?? true
    }

    /// It runs on a street that shares its offers: nobody chooses this crew, it opens its day by itself.
    private var isPooled: Bool {
        guard let offer = model.phase.value?.offer else { return false }
        return offer.isPooled && offer.status == "pending" && offer.group == nil
    }

    /// While it waits for Pantopus there is no yes yet, but there is a no. And once a home takes its choice back, the offer can be too.
    private func hasSteps(_ offer: CrewDayProposalDTO) -> Bool {
        offer.can?.confirm == true || offer.can?.decline == true || offer.can?.withdraw == true || offer.group != nil
    }

    @ViewBuilder
    private func sections(_ check: CrewDayCalendarCheckDTO) -> some View {
        let offer = check.offer
        if let group = offer.group {
            CrewDayGroupCard(group: group).id(CrewDayGroupCard.top).crewDaySection(.leading, 0)
        } else if isPooled {
            CrewDayPooledState(check: check).crewDaySection(.leading, 0)
            if let yes = offer.yesAhead {
                CrewDayYesAheadCard(businessId: businessId, offer: offer, yes: yes, isLocked: model.busy != nil, take: model.take, open: open)
                    .crewDaySection(.leading, 0)
            }
        } else {
            CrewDayStateCard(
                tone: offer.status == "chosen" && !check.canConfirm && !offer.waitsForPantopus ? "warn" : "info",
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
            // While it waits for Pantopus the card above says the same; so do the cards of a shared offer that can't be opened.
            if check.text != offer.text, !isPooled || check.canConfirm {
                CrewDayQuietLine(icon: check.canConfirm ? .checkCircle : .alertCircle, text: check.text)
            }
        }
        .crewDaySection(.leading, 1)
        if !model.teams.isEmpty, offer.group == nil, offer.status == "chosen" || isPooled { whichTeam(offer).crewDaySection(.leading, 2) }
        CrewDayPanel(title: "What you offered") {
            CrewDayRows(rows: rows(of: offer))
        }
        .crewDaySection(.trailing, 2)
        if mayOpen(check), offer.group == nil {
            CrewDayChoice(
                title: "Also show it to people nearby on Pantopus",
                detail: "The homes that asked hear about it either way.",
                isBox: true,
                isOn: isDiscoverable
            ) { isDiscoverable.toggle() }
                .crewDaySection(.trailing, 3)
        }
        if offer.status == "chosen", offer.group == nil {
            CrewDayQuietLine(
                icon: .info,
                text: offer.reserved.isPossible ? "Opening the day closes your other offers for these hours."
                    : "Opening the day books nobody: each home checks its own price. It closes your other offers for these hours."
            )
            .crewDaySection(.trailing, 4)
        }
    }

    /// With another team picked the server looks again when the day is opened, and says what is in the way.
    private func mayOpen(_ check: CrewDayCalendarCheckDTO) -> Bool {
        check.canConfirm || model.otherTeam != nil
    }

    private func whichTeam(_ offer: CrewDayProposalDTO) -> some View {
        CrewDayPanel(title: "Which team goes", identifier: "crewDay.calendarCheck.team") {
            ForEach(model.teams) { team in
                CrewDayChoice(title: team.name, isOn: (model.picked ?? offer.teamId) == team.id) { model.picked = team.id }
            }
            if let other = model.teams.first(where: { $0.id == model.otherTeam }) {
                CrewDayWords(text: "We check \(other.name)'s time when you open the day.", isQuiet: true)
            }
        }
    }

    /// A yes to the group that is on the page, or to coming although too few are left. What is in its way stands with the calendar.
    @ViewBuilder
    private func groupButtons(_ group: CrewDayGroupDTO, canConfirm: Bool) -> some View {
        if canConfirm, group.can?.accept == true || group.can?.guarantee == true {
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
            answered
            if let group = check.offer.group {
                if model.hasChanged {
                    CrewDayGroupReadAgain(group: group) { model.readsGroupAgain($0) }
                } else {
                    groupButtons(group, canConfirm: check.canConfirm)
                }
            } else if isPooled { pooledSteps(check) } else if check.offer.can?.withdraw == true {
                GhostButton(title: "Take it back", isLoading: model.busy == "withdraw", isEnabled: model.busy == nil) {
                    await model.withdraw()
                }
                .accessibilityIdentifier("crewDay.calendarCheck.withdraw")
            } else if mayOpen(check) {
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
        if mayOpen(check) {
            CrewDayWords(
                text: check.offer.reserved.isPossible ? CrewDayPooledWords.openingReserved : CrewDayPooledWords.opening,
                isQuiet: true
            )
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
