//
//  CrewDayWorksForMe.swift
//  Pantopus
//
//  In a street that shares its offers each home says for itself which days work, as many as suit, one of them its first choice.
//  A yes books nothing: once a crew opens its day, the home checks the work and its total, and reserves if it still wants to.
//

import SwiftUI

/// What a yes means, once above the offers.
struct CrewDayWorksIntro: View {
    let request: CrewDayRequestDTO

    private var hasOpenDay: Bool {
        request.offers.contains { $0.openDay != nil }
    }

    var body: some View {
        CrewDayHeading(text: hasOpenDay ? "Other days on your street" : "Which days work for you?")
        CrewDayWords(
            text: "Say yes to as many as you like. \(request.pool?.text ?? "") A yes books nothing, holds nothing on a card and costs "
                + "nothing. When a crew opens its day, you confirm the day, the work and the total yourself."
        )
        if request.offers.contains(where: { $0.openDay == nil && $0.can?.works == true }) {
            CrewDayQuietLine(icon: .star, text: "Star the one you like best: it is a wish, not a promise.")
        }
    }
}

struct CrewDayWorksForMe: View {
    let offer: CrewDayProposalDTO
    let model: CrewDayRequestModel
    let open: CrewDayOpen
    /// What this home reserved and waits for; nil without that.
    var reservation: CrewDayRequestDTO.Reservation?

    private var isSaying: Bool {
        model.busy == "works \(offer.id)"
    }

    private var which: String {
        "\(offer.crew?.name ?? "this crew"), \(offer.dateText)"
    }

    var body: some View {
        if let day = offer.openDay { opened(day) } else {
            if offer.bookingOpen == false, let text = offer.bookingText, !text.isEmpty { CrewDayQuietLine(icon: .info, text: text) }
            if offer.can?.works == true { buttons.disabled(model.busy != nil).opacity(isSaying ? 0.6 : 1) }
            // Under the box: it stays where it was tapped.
            if let works = offer.works { said(works) }
        }
    }

    @ViewBuilder
    private func opened(_ day: CrewDayProposalDTO.OpenDay) -> some View {
        if let visit = day.bookingId {
            PrimaryButton(title: "Open my visit") { open(.crewDay(.visit(id: visit))) }
                .accessibilityIdentifier("crewDay.offer.visit")
        } else if reservation?.status == "assigned" {
            CrewDayWords(
                text: "This day is open already. A crew is checking your reservation, so to book this one you leave that first."
            )
        } else if reservation != nil {
            CrewDayWords(text: "This day is open already. If you book it, your reservation ends.")
            GhostButton(title: "Check and reserve") { check(day) }
                .accessibilityLabel("Check and reserve: \(which)")
                .accessibilityIdentifier("crewDay.offer.openDay")
        } else {
            CrewDayWords(text: "The day is open. Nothing is booked for you yet: you confirm the work and the total there.")
            PrimaryButton(title: "Check and reserve") { check(day) }
                .accessibilityLabel("Check and reserve: \(which)")
                .accessibilityIdentifier("crewDay.offer.openDay")
        }
    }

    private func check(_ day: CrewDayProposalDTO.OpenDay) {
        open(.crewDay(.invitation(code: day.code, via: .request)))
    }

    @ViewBuilder
    private func said(_ works: CrewDayProposalDTO.Works) -> some View {
        if let cents = works.priceCents, let option = works.optionLabel {
            CrewDayRows(rows: [.init(label: "For a home like yours: \(option)", value: CrewDayMoney.text(cents))])
        }
        CrewDayWords(text: works.priceState == "asked" ? "\(works.text) It counts for the crew once there is a price for you." : works.text)
    }

    private var buttons: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayChoice(title: "Works for me", isBox: true, isOn: offer.works != nil) {
                say(CrewDayWorksBody(isOn: offer.works == nil), done: offer.works == nil ? "Saved. Nothing is booked." : "Taken back.")
            }
            .accessibilityLabel("Works for me: \(which)")
            .accessibilityIdentifier("crewDay.offer.works")
            if let works = offer.works {
                CrewDayIconButton(title: "My first choice", icon: works.isFirst ? .starFill : .star) {
                    say(
                        CrewDayWorksBody(isOn: true, isFirst: !works.isFirst),
                        done: works.isFirst ? "Saved. Nothing is booked." : "Saved as your first choice. Nothing is booked."
                    )
                }
                .accessibilityLabel("My first choice: \(which)")
                .accessibilityAddTraits(works.isFirst ? .isSelected : [])
                .accessibilityIdentifier("crewDay.offer.first")
            }
        }
    }

    private func say(_ body: CrewDayWorksBody, done: String) {
        Task {
            guard await !model.run("works \(offer.id)", CrewDayEndpoints.works(offer: offer.id, body), done: done) else { return }
            // Said where the tap was, not at the top of a long page.
            guard let problem = model.problem else { return }
            model.toast = ToastMessage(text: problem, kind: .error)
            model.problem = nil
        }
    }
}
