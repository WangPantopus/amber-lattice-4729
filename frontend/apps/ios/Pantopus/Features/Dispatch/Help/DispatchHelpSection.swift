//
//  DispatchHelpSection.swift
//  Pantopus
//
//  The request page's 2B parts (Track A Sub-Wave 2B; addendum `ta-core` 2B.3–2B.7): for an invited person, what is
//  offered (a favor, or the amount and what they keep); for the requester, who is helping (first name and last
//  initial, once someone said yes), the card hold, a Crew Day's window and a moved date to approve again; for a crew,
//  its day's homes by area and "Move the day". Nothing about who else was asked, ever.
//

import SwiftUI

struct DispatchHelpSection: View {
    let dispatch: DispatchDTO
    let model: DispatchDetailModel

    var body: some View {
        // A person's invite only (a business answers with its quote form, opened from the business).
        if let help = dispatch.invite?.help?.pool == nil ? model.personOffer ?? dispatch.invite?.help : dispatch.invite?.help,
           dispatch.role == "invited", model.businessId == nil {
            DispatchPanel(identifier: "dispatch.help.offer") {
                if help.pool == "favor" {
                    QuoteAmountRow(label: "A favor", text: "$0")
                }
                if let offer = help.offerText { QuoteAmountRow(label: "They offer", text: offer) }
                if let keep = help.whatYouGetText { QuoteAmountRow(label: "You get", text: keep) }
                if let crew = help.crewDay { crewLine(crew) }
                DispatchNote(text: "Say yes and you're booked if you're first. Passing is private: nobody is told.", icon: .lock)
            }
        }
        if dispatch.role == "requester" { requester }
        // A helper bringing someone's item (2C): collect it first.
        if dispatch.role == "fulfiller", dispatch.routeMode == "favor", dispatch.scope?.category == "package_pickup" {
            GoodsRunPanel(runId: dispatch.id)
        }
        if dispatch.role == "fulfiller", dispatch.actions.refund {
            DispatchPanel(identifier: "dispatch.help.refund") {
                if let words = dispatch.help?.payment?.payeeGetsText { QuoteAmountRow(label: "You get", text: words) }
                GhostButton(title: "Give the payment back", isLoading: model.working == "refund") { await model.refundPayment() }
                    .accessibilityIdentifier("dispatch.help.refund")
            }
        }
        if dispatch.isBusinessSide, let crew = dispatch.help?.crewDay ?? dispatch.invite?.help?.crewDay {
            DispatchCrewDayPanel(crew: crew, model: model)
        }
    }

    @ViewBuilder private var requester: some View {
        let help = dispatch.help
        if help?.fulfillerPerson != nil || help?.payment?.sentence != nil || help?.crewDay != nil || dispatch.status == "changed" {
            DispatchPanel(identifier: "dispatch.help.requester") {
                if let person = help?.fulfillerPerson {
                    DispatchHeading(text: "Helping you")
                    DispatchBusinessLine(business: person)
                }
                if let crew = help?.crewDay { crewLine(crew) }
                if let words = help?.payment?.sentence { DispatchNote(text: words, icon: .creditCard) }
                if dispatch.actions.pay {
                    PrimaryButton(title: "Hold the amount on your card", isLoading: model.working == "deposit") { await model.payHold() }
                        .accessibilityIdentifier("dispatch.help.payHold")
                }
                if dispatch.status == "changed", help?.termsDigest != nil {
                    DispatchNote(text: "They moved the date. Approve the new one, or cancel and nothing is charged.", icon: .calendar)
                    if let by = help?.crewDay?.approveBy.flatMap({ DispatchWindowDTO(startAt: $0).shown }) {
                        DispatchNote(text: "Approve by \(by), or your spot is let go.", icon: .clock, tint: Theme.Color.warning)
                    }
                    PrimaryButton(title: "Approve the new date", isLoading: model.working == "approve") { await model.reapprove() }
                        .accessibilityIdentifier("dispatch.help.reapprove")
                }
            }
        }
    }

    private func crewLine(_ crew: DispatchCrewDayDTO) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            DispatchHeading(text: "Crew Day")
            if let text = crew.text { Text(text).scaledFont(14.5).foregroundStyle(Theme.Color.appText) }
            if let window = crew.window?.shown { QuoteAmountRow(label: "When", text: window) }
            if let homes = crew.homeCount, dispatch.isBusinessSide { QuoteAmountRow(label: "Homes", text: String(homes)) }
        }
    }
}

/// A crew's view of its day: each home by area, its state and price, and "Move the day" for weather.
private struct DispatchCrewDayPanel: View {
    let crew: DispatchCrewDayDTO
    let model: DispatchDetailModel
    @State private var day: CrewDayHomesDTO?
    @State private var moving = false
    /// Two days on at 8 AM: a working morning, not the clock time it was opened.
    @State private var start = Calendar.current.date(
        bySettingHour: 8, minute: 0, second: 0, of: Date().addingTimeInterval(2 * 86400)
    ) ?? Date().addingTimeInterval(2 * 86400)
    @State private var hours = 4
    @State private var problem: String?

    var body: some View {
        DispatchPanel(identifier: "dispatch.help.crewDay") {
            DispatchHeading(text: "Your Crew Day")
            if let window = (day?.window ?? crew.window)?.shown { QuoteAmountRow(label: "When", text: window) }
            ForEach(day?.homes ?? []) { home in
                QuoteAmountRow(
                    label: [home.areaLabel, home.distanceText].compactMap { $0 }.joined(separator: " \u{00B7} "),
                    text: home.priceText ?? DispatchStatusLook.words(home.status ?? "", role: "fulfiller")
                )
            }
            GhostButton(title: moving ? "Keep the day" : "Move the day (weather)") { moving.toggle() }
                .accessibilityIdentifier("dispatch.help.moveDay")
            if moving {
                DatePicker("New start", selection: $start, in: Date()..., displayedComponents: [.date, .hourAndMinute])
                Stepper("For \(hours) hours", value: $hours, in: 1...12)
                PrimaryButton(title: "Ask every home to approve", isLoading: model.working == "reschedule") {
                    problem = await model.reschedule(groupId: crew.groupId, start: start, hours: hours)
                    if problem == nil {
                        moving = false
                        await read()
                    }
                }
                .accessibilityIdentifier("dispatch.help.moveDaySend")
            }
            if let problem { DispatchNote(text: problem, icon: .alertCircle, tint: Theme.Color.error) }
        }
        .task { await read() }
    }

    private func read() async {
        day = try? await model.api.request(DispatchEndpoints.crewDay(groupId: crew.groupId, businessId: model.businessId))
    }
}
