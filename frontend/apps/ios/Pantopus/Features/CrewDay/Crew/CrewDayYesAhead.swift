//
//  CrewDayYesAhead.swift
//  Pantopus
//
//  "Say yes now": the crew says to its own offer how many homes it comes for, and the day opens once they have reserved and its
//  calendar is free. Homes read nothing of it.
//

import SwiftUI

@Observable
@MainActor
final class CrewDayYesAheadModel {
    private(set) var busy: String?
    private(set) var problem: String?
    /// The yes needs a calendar to look at: the way there stands under the reason.
    private(set) var needsCalendar = false

    /// Answers the offer as it is now; nil where the server said no, or nothing came back.
    func say(_ yes: CrewDayYesAheadDTO, to offer: CrewDayProposalDTO, most: Int) async -> CrewDayProposalDTO? {
        await send("say", CrewDayCrewEndpoints.sayYesAhead(offer: offer.id, .init(version: yes.version, mostHomes: most)))
    }

    func takeBack(from offer: CrewDayProposalDTO) async -> CrewDayProposalDTO? {
        await send("back", CrewDayCrewEndpoints.takeYesBack(offer: offer.id))
    }

    /// An answer got lost, and the offer that was read since shows that the tap arrived.
    func arrived() {
        problem = nil
    }

    private func send(_ step: String, _ endpoint: Endpoint) async -> CrewDayProposalDTO? {
        guard busy == nil else { return nil }
        busy = step
        (problem, needsCalendar) = (nil, false)
        defer { busy = nil }
        do {
            let answer: CrewDayProposalAnswer = try await APIClient.shared.request(
                endpoint, expectedSessionGeneration: CrewDayReports.shared.asked.session
            )
            NotificationCenter.default.post(name: .crewDaysChanged, object: nil)
            return answer.offer
        } catch {
            problem = CrewDayErrors.message(error)
            needsCalendar = CrewDayErrors.code(error) == "NEEDS_CALENDAR"
            return nil
        }
    }
}

/// On the page of an offer to a street that shares its offers.
struct CrewDayYesAheadCard: View {
    let businessId: String
    let offer: CrewDayProposalDTO
    let yes: CrewDayYesAheadDTO
    /// What the page does just now: it opens the day, or takes the offer back.
    let pageStep: String?
    /// The offer that an answer brought. Nil: the page reads it again, and answers what it is by then.
    let take: @MainActor (CrewDayProposalDTO?) async -> CrewDayProposalDTO?
    let open: CrewDayOpen
    @State private var model = CrewDayYesAheadModel()
    @State private var picked: Int?

    /// As many as the offer takes, until another number is picked.
    private var most: Int {
        min(max(picked ?? yes.mostHomes, yes.leastHomes), max(yes.mostHomes, yes.leastHomes))
    }

    var body: some View {
        CrewDayPanel(title: "Say yes now", identifier: "crewDay.yesAhead") {
            if let given = yes.given {
                CrewDayWords(text: "\(given.byName) said yes on \(given.atText), for up to \(CrewDayCount.homes(given.mostHomes)).")
                    .accessibilityIdentifier("crewDay.yesAhead.given")
            }
            if yes.given?.stands == false {
                CrewDayQuietLine(icon: .alertCircle, text: yes.text)
            } else {
                CrewDayWords(text: yes.text, isQuiet: yes.given != nil)
            }
            if yes.can?.say == true, yes.leastHomes < yes.mostHomes { number }
            CrewDayProblemNote(text: model.problem)
            if model.needsCalendar {
                CrewDayIconButton(title: "Calendars", icon: .calendar) { open(.crewDay(.calendars(businessId: businessId))) }
                    .accessibilityIdentifier("crewDay.yesAhead.calendars")
            }
            if yes.can?.say == true {
                PrimaryButton(title: "Say yes now", isLoading: model.busy == "say", isEnabled: isFree) { await say() }
                    .accessibilityIdentifier("crewDay.yesAhead.say")
            }
            if yes.can?.takeBack == true {
                GhostButton(title: "Take it back", isLoading: model.busy == "back", isEnabled: isFree) { await takeBack() }
                    .accessibilityHint("Takes back the yes. Your offer stays.")
                    .accessibilityIdentifier("crewDay.yesAhead.back")
            }
        }
    }

    private var isFree: Bool {
        model.busy == nil && pageStep == nil
    }

    private var number: some View {
        CrewDayField(label: "Up to how many homes?", isGroup: true) {
            Stepper(value: Binding(get: { most }, set: { picked = $0 }), in: yes.leastHomes...yes.mostHomes) {
                Text(CrewDayCount.homes(most))
                    .scaledFont(15, weight: .medium)
                    .foregroundStyle(Theme.Color.appText)
            }
            .disabled(!isFree)
            .accessibilityIdentifier("crewDay.yesAhead.homes")
        }
    }

    private func say() async {
        let wanted = most
        let answer = await model.say(yes, to: offer, most: wanted)
        let now = await take(answer)
        guard answer == nil, let now else { return }
        // The yes stands, or it has opened the day already.
        let given = now.yesAhead?.given
        if now.crewDayId != nil || given?.stands == true && given?.mostHomes == wanted { model.arrived() }
    }

    private func takeBack() async {
        let answer = await model.takeBack(from: offer)
        let now = await take(answer)
        if answer == nil, let now, let yes = now.yesAhead, yes.given == nil { model.arrived() }
    }
}
