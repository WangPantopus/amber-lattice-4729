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
    private var roster: CrewDayTeamsDTO?
    var teams: [CrewDayTeamsDTO.Team] {
        guard let roster, roster.on else { return [] }
        return roster.teams
    }

    var picked: String?
    private let reader = CrewDayReports.shared.asked
    private var readNumber = 0
    private var needsTeam = false
    private(set) var phase = CrewDayPhase<CrewDayCalendarCheckDTO>.loading
    private(set) var busy: String?
    let calendarReview = CrewDayCalendarReview()
    var problem: String?
    /// Not a fault: the crew's yes was heard, and Pantopus looks for somebody on duty that day.
    private(set) var heard: String?

    init(businessId: String, offerId: String) {
        self.businessId = businessId
        self.offerId = offerId
    }

    /// Another team than the one offered, to say with the yes; nil where the offered one goes.
    var otherTeam: String? {
        picked == phase.value?.offer.teamId ? nil : picked
    }

    private var current: Bool {
        let now = CrewDayReports.shared.asked
        return reader.account != nil && now.account == reader.account && now.session == reader.session
    }

    func forget() {
        readNumber += 1
        calendarReview.answer(false)
        phase = .gone
        picked = nil
        roster = nil
        problem = nil
        heard = nil
    }

    func load() async {
        guard busy == nil, current else { return }
        readNumber += 1
        let number = readNumber
        do {
            let (check, latest) = try await read()
            guard number == readNumber, busy == nil, current, !Task.isCancelled else { return }
            let changed = roster != latest || phase.value?.offer.teamId != check.offer.teamId
            roster = latest
            if let picked, changed || !teams.contains(where: { $0.id == picked }) {
                self.picked = nil
                needsTeam = true
            }
            if let team = check.offer.teamId, !teams.contains(where: { $0.id == team }) { needsTeam = true }
            phase = .loaded(check)
        } catch {
            guard current else { return }
            if CrewDayErrors.deniesAccess(error) { return forget() }
            guard number == readNumber, busy == nil else { return }
            if picked != nil { needsTeam = true }
            picked = nil
            roster = nil
            phase = .after(error, showing: .loading)
        }
    }

    private func read() async throws -> (CrewDayCalendarCheckDTO, CrewDayTeamsDTO?) {
        guard current else { throw CancellationError() }
        let check: CrewDayCalendarCheckDTO = try await request(CrewDayCrewEndpoints.calendar(offer: offerId))
        let list: CrewDayListDTO = try await request(CrewDayCrewEndpoints.list(businessId: businessId))
        guard check.belongs(to: businessId, offerId: offerId, on: list), check.hasReadableTerms else { throw APIError.notFound }
        do {
            let page: CrewDayTeamsDTO = try await request(CrewDayTeamEndpoints.teams(businessId: businessId))
            guard !page.teams.contains(where: \.id.isEmpty),
                  Set(page.teams.map(\.id)).count == page.teams.count else { throw APIError.notFound }
            return (check, page)
        } catch {
            guard check.offer.teamId == nil, picked == nil, roster == nil, case .notFound = error as? APIError else { throw error }
            return (check, nil)
        }
    }

    private func request<Answer: Decodable & Sendable>(_ endpoint: Endpoint) async throws -> Answer {
        let result: Answer = try await APIClient.shared.request(endpoint, expectedSessionGeneration: reader.session)
        guard current, !Task.isCancelled else { throw CancellationError() }
        return result
    }

    var selectedTeam: String? {
        picked ?? (needsTeam ? nil : phase.value?.offer.teamId)
    }

    var showTeams: Bool {
        teams.count > 1 || needsTeam
    }

    func mayOpen(_ check: CrewDayCalendarCheckDTO) -> Bool {
        let offer = check.offer
        guard current, check == phase.value, check.canConfirm, check.clash == nil, check.hasReadableTerms,
              !check.needsGroupReview, offer.can != nil, !offer.waitsForPantopus,
              !needsTeam || picked != nil, picked == nil || teams.contains(where: { $0.id == picked }) else { return false }
        if offer.isPooled { return offer.status == "pending" && offer.canOpen && !check.hasTripConditions }
        return offer.status == "chosen" && offer.can?.confirm == true
    }

    private func unchanged(_ expected: CrewDayCalendarCheckDTO, team: String?) async throws -> Bool {
        let (fresh, latest) = try await read()
        return fresh == expected && latest == roster && team == picked && mayOpen(expected)
    }

    private func beforeSending(_ expected: CrewDayCalendarCheckDTO) -> @MainActor @Sendable () throws -> Void {
        let number = readNumber
        let team = picked
        return { [weak self] in
            guard let self, current, !Task.isCancelled, readNumber == number, busy != nil,
                  phase.value == expected, picked == team else { throw CancellationError() }
        }
    }

    private func recheck(_ expected: CrewDayCalendarCheckDTO) async throws {
        let (fresh, latest) = try await read()
        guard current, expected == phase.value, fresh == expected, latest == roster else {
            throw CrewDayNotStarted(words: "The offer or team changed. Check the latest details before you decide.")
        }
    }

    /// The normal refresh waits while confirming. An open calendar question still needs a current offer.
    func recheckQuestion() async {
        guard let question = calendarReview.question, let check = phase.value else { return }
        do {
            try await recheck(check)
        } catch {
            if CrewDayErrors.deniesAccess(error) || calendarReview.question?.id == question.id { forget() }
        }
    }

    func refresh() async {
        problem = nil
        heard = nil
        await load()
    }

    /// The crew's yes; answers the day it opened.
    func confirm(discoverable: Bool) async -> String? {
        guard busy == nil, let check = phase.value, mayOpen(check) else { return nil }
        let team = picked
        readNumber += 1
        busy = "confirm"
        problem = nil
        heard = nil
        do {
            guard try await unchanged(check, team: team) else {
                throw CrewDayNotStarted(words: "The offer or team changed. Check the latest details before you decide.")
            }
            let endpoint = CrewDayCrewEndpoints.confirm(
                offer: offerId, discoverable: discoverable, teamId: otherTeam, dispatchGuard: beforeSending(check)
            )
            let answer: CrewDayDetailAnswer = try await calendarReview.request(endpoint) {
                try await self.unchanged(check, team: team)
            }
            guard current, phase.value == check, answer.crewDay.businessUserId == businessId else { throw APIError.notFound }
            busy = nil
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return answer.crewDay.id
        } catch {
            busy = nil
            if CrewDayErrors.deniesAccess(error) {
                forget()
                return nil
            }
            guard current, phase.value == check else { return nil }
            if ["NOT_POSSIBLE", "TEAM_NEEDED"].contains(CrewDayErrors.code(error)) {
                needsTeam = picked != nil || check.offer.teamId != nil
                picked = nil
            }
            let said = CrewDayErrors.message(error)
            if CrewDayErrors.code(error) == "NEEDS_DUTY" { heard = said } else { problem = said }
            // Nothing opened; what changed meanwhile shows under the reason.
            await load()
            return nil
        }
    }

    /// Before anybody chose it, or once they changed their mind.
    func withdraw() async {
        guard busy == nil, current, let check = phase.value, check.offer.can?.withdraw == true else { return }
        readNumber += 1
        busy = "withdraw"
        problem = nil
        do {
            try await recheck(check)
            let endpoint = CrewDayCrewEndpoints.withdraw(offer: offerId, dispatchGuard: beforeSending(check))
            let _: CrewDayProposalAnswer = try await request(endpoint)
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
        } catch {
            if CrewDayErrors.deniesAccess(error) { forget() } else { problem = CrewDayErrors.message(error) }
        }
        busy = nil
        if phase.value == check { await load() }
    }

    func decline(note: String) async -> Bool {
        guard busy == nil, current, let check = phase.value, check.offer.can?.decline == true else { return false }
        readNumber += 1
        busy = "decline"
        problem = nil
        do {
            try await recheck(check)
            let endpoint = CrewDayCrewEndpoints.decline(offer: offerId, note: note, dispatchGuard: beforeSending(check))
            let _: CrewDayProposalAnswer = try await request(endpoint)
            busy = nil
            guard current, phase.value == check else { return false }
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return true
        } catch {
            busy = nil
            if CrewDayErrors.deniesAccess(error) { forget() } else if phase.value == check {
                problem = CrewDayErrors.message(error)
                await load()
            }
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
                if hasSteps(check) { dock(check) }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "This offer isn't here any more") { await model.load() }
            }
        }
        .onChange(of: AuthManager.shared.requestSessionGeneration) { _, _ in model.forget() }
        .onDisappear { model.forget() }
        .onChange(of: model.phase.value) { _, _ in
            isDeclining = false
            isDiscoverable = false
        }
        .readsAgain(every: .seconds(60)) {
            if model.calendarReview.question == nil { await model.load() } else { await model.recheckQuestion() }
        }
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
        return offer.isPooled && offer.status == "pending"
    }

    /// While it waits for Pantopus there is no yes yet, but there is a no. And once a home takes its choice back, the offer can be too.
    private func hasSteps(_ check: CrewDayCalendarCheckDTO) -> Bool {
        mayOpen(check) || check.offer.can?.decline == true || check.offer.can?.withdraw == true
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
                words: offer.text ?? check.text
            )
            .crewDaySection(.leading, 0)
        }
        // An offer that ended under the tap has no foot any more, and why nothing happened still has to be read.
        if !hasSteps(check), model.problem != nil || model.heard != nil {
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
        if model.showTeams, offer.status == "chosen" || isPooled { whichTeam(offer).crewDaySection(.leading, 2) }
        CrewDayPanel(title: "What you offered") {
            CrewDayRows(rows: rows(of: offer))
            if check.hasTripConditions, check.hasReadableTerms, let lines = check.termsText {
                ForEach(Array(lines.enumerated()), id: \.offset) { _, text in CrewDayWords(text: text) }
            }
            if check.needsGroupReview {
                CrewDayWords(text: "This group needs a separate review before the day can open.")
            }
        }
        .crewDaySection(.trailing, 2)
        if mayOpen(check) {
            CrewDayChoice(
                title: "Also show it to people nearby on Pantopus",
                detail: "The homes that asked hear about it either way.",
                isBox: true,
                isOn: isDiscoverable
            ) { isDiscoverable.toggle() }
                .disabled(model.busy != nil)
                .crewDaySection(.trailing, 3)
        }
        if offer.status == "chosen", !check.needsGroupReview, !offer.isPooled {
            CrewDayQuietLine(
                icon: .info,
                text: "Opening the day books nobody: each home checks its own price. It closes your other offers for these hours."
            )
            .crewDaySection(.trailing, 4)
        }
    }

    /// A different team never overrides the current calendar decision.
    private func mayOpen(_ check: CrewDayCalendarCheckDTO) -> Bool {
        model.mayOpen(check)
    }

    private func whichTeam(_: CrewDayProposalDTO) -> some View {
        CrewDayPanel(title: "Which team goes", identifier: "crewDay.calendarCheck.team") {
            if model.teams.isEmpty { CrewDayWords(text: "No team is available. Pull down to check again.") }
            ForEach(model.teams) { team in
                CrewDayChoice(title: team.name, isOn: model.selectedTeam == team.id) { model.picked = team.id }
                    .disabled(model.busy != nil)
            }
            if let other = model.teams.first(where: { $0.id == model.otherTeam }) {
                CrewDayWords(text: "We check \(other.name)'s time when you open the day.", isQuiet: true)
            }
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
            } else if mayOpen(check) {
                PrimaryButton(
                    title: "We're free. Open the day",
                    isLoading: model.busy == "confirm",
                    isEnabled: model.busy == nil
                ) {
                    await opens()
                }
                .accessibilityIdentifier("crewDay.calendarCheck.confirm")
                if check.offer.can?.decline == true {
                    GhostButton(title: "We can't do it", isEnabled: model.busy == nil) { isDeclining = true }
                        .accessibilityIdentifier("crewDay.calendarCheck.decline")
                }
            } else if check.offer.can?.decline == true, check.offer.waitsForPantopus {
                // Nothing is asked of the crew yet, so no is there but isn't what stands out.
                GhostButton(title: "We can't do it", isEnabled: model.busy == nil) { isDeclining = true }
                    .accessibilityIdentifier("crewDay.calendarCheck.decline")
            } else if check.offer.can?.decline == true {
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
            line: "They can look at other offers right away.",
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
