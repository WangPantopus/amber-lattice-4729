//
//  CrewDayReservationPicking.swift
//  Pantopus
//
//  What a home picks: one crew and day, or several that all work for it, each with its own work and total.
//

import SwiftUI

struct CrewDayReservationPicking: View {
    let page: CrewDayReservationPageDTO
    let model: CrewDayReservationModel

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s3) {
            CrewDayWords(text: CrewDayReservationView.nothingHeld)
            if model.canMatch { modes }
            // A change stays with the home it was made for.
            if model.homes.count > 1, !model.isChanging { homes }
            CrewDayHeading(text: model.mode == .matchMe ? "Which days are fine for you?" : "Which crew and day?")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .crewDayStepStarts()
        .crewDaySection(.leading, 0)
        ForEach(Array(page.offers.enumerated()), id: \.element.id) { index, offer in
            CrewDayReservationOffer(offer: offer, model: model)
                // Two across where there is room, like the offers themselves.
                .crewDaySection(index.isMultiple(of: 2) ? .leading : .trailing, 1 + index)
        }
    }

    private var homes: some View {
        CrewDayPicker(
            label: "Which home?",
            choices: model.homes.map { ($0.id, $0.label) },
            selection: Binding(get: { model.homeId ?? "" }, set: { use(home: $0) }),
            identifier: "crewDay.reservation.home"
        )
    }

    private func use(home id: String) {
        Task { await model.use(home: id) }
    }

    private var modes: some View {
        CrewDayField(label: "How do you want to reserve?", isGroup: true) {
            VStack(spacing: Spacing.s2) {
                CrewDayChoice(title: "Reserve one crew", detail: "One crew on one day, and no other.", isOn: model.mode == .thisCrew) {
                    model.use(.thisCrew)
                }
                .accessibilityIdentifier("crewDay.reservation.thisCrew")
                CrewDayChoice(
                    title: "Let Pantopus match me",
                    detail: "Pick every day that's fine, up to \(max(page.most, 2)). You get one of them, and no other.",
                    isOn: model.mode == .matchMe
                ) { model.use(.matchMe) }
                    .accessibilityIdentifier("crewDay.reservation.matchMe")
            }
        }
    }
}

private struct CrewDayReservationOffer: View {
    let offer: CrewDayReservationPageDTO.Offer
    let model: CrewDayReservationModel

    private var pick: CrewDayReservationModel.Pick? {
        model.picks[offer.id]
    }

    private var isMatch: Bool {
        model.mode == .matchMe
    }

    var body: some View {
        CrewDayPanel(identifier: "crewDay.reservation.offer") {
            if let crew = offer.crew { CrewDayCrewLine(crew: crew) }
            CrewDayWhen(text: "\(offer.dateText), \(offer.windowText)")
            CrewDayWords(text: offer.needsText, isQuiet: true)
            if let rain = offer.rainText, !rain.isEmpty { CrewDayWords(text: rain, isQuiet: true) }
            if offer.can?.reserve == true {
                CrewDayChoice(
                    title: isMatch ? "This day is fine" : "This crew and day",
                    detail: pick == nil ? from : nil,
                    isBox: isMatch,
                    isOn: pick != nil
                ) { model.choose(offer) }
                    .accessibilityIdentifier("crewDay.reservation.pick")
                if let pick { work(pick) }
            } else if let why = offer.why {
                CrewDayQuietLine(icon: .info, text: why)
            }
        }
    }

    /// "One story, $217.60 including tax": what is picked with a tap.
    private var from: String? {
        guard let option = offer.fitting else { return nil }
        return "\(option.label), \(option.priceText)\(option.addsTax ? "" : " including tax")"
    }

    @ViewBuilder
    private func work(_ pick: CrewDayReservationModel.Pick) -> some View {
        if let reserved = pick.reserved { CrewDayWords(text: "You reserved: \(reserved). Pick it again, extras too.") }
        if offer.options.count > 1 || pick.optionId == nil {
            CrewDayPicker(
                label: "What fits your home?",
                choices: (pick.optionId == nil ? [("", "Pick one")] : [])
                    + offer.options.map { ($0.id, "\($0.label), \($0.priceText)") },
                selection: Binding(get: { pick.optionId ?? "" }, set: { if !$0.isEmpty { model.use(option: $0, for: offer.id) } }),
                identifier: "crewDay.reservation.option"
            )
        }
        if !offer.addOns.isEmpty { CrewDayWords(text: "Anything else?", isQuiet: true) }
        ForEach(offer.addOns) { extra in
            CrewDayChoice(
                title: extra.label,
                detail: CrewDayEstimate.more(extra.priceCents, addsTax: offer.addsTax),
                isBox: true,
                isOn: pick.addOns.contains(extra.id)
            ) { model.toggle(addOn: extra.id, for: offer.id) }
        }
        if offer.addsTax {
            // The server works out the exact total once it is asked for; estimates aren't added up here.
            CrewDayWords(text: CrewDayEstimate.under, isQuiet: true)
        } else if let total = model.total(offer) {
            CrewDayRows(rows: [.init(label: "Your total", value: CrewDayMoney.text(total), under: "Including tax")])
        }
        if isMatch {
            CrewDayChoice(
                title: "My first choice",
                detail: "We try this one first. It isn't a promise.",
                isBox: true,
                isOn: model.first == offer.id
            ) { model.prefer(offer.id) }
                .accessibilityIdentifier("crewDay.reservation.first")
        }
    }
}
