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
        if let visit = request.openDays.first(where: { $0.openDay?.bookingId != nil }) {
            // Asking for more yeses would sound as if the visit needed them. While it stands, no crew counts one.
            CrewDayWords(text: "You have a visit on \(visit.dateText). A yes here only counts if that visit falls away.")
        } else {
            CrewDayWords(
                text: "Say yes to as many as you like. \(request.pool?.text ?? "") A yes books nothing, holds nothing on a card and "
                    + "costs nothing. When a crew opens its day, you confirm the day, the work and the total yourself."
            )
        }
        if request.reservedVisit == nil, request.offers.contains(where: { $0.openDay == nil && $0.can?.works == true }) {
            // Said before the first yes too: a line that came with it would move what was just tapped.
            CrewDayQuietLine(icon: .star, text: "Star the one you like best: it is a wish, not a promise.")
        }
    }
}

/// What the offer costs this home, in the server's words, the same before and after its yes.
struct CrewDayPriceForMe: View {
    let offer: CrewDayProposalDTO

    var body: some View {
        if let price = offer.priceText, !price.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                Text(price)
                    .scaledFont(20, weight: .bold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                // Before the yes too: a line that came with it would push the box away from under the finger.
                if let option = offer.works?.optionLabel ?? offer.priceForMe?.label, !option.isEmpty {
                    CrewDayWords(text: "For a home like yours: \(option)", isQuiet: true)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("crewDay.offer.price")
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
            if offer.priceForMe == nil, offer.can?.works == true {
                CrewDayQuietLine(
                    icon: .info,
                    text: "The crew prices homes like yours in private. Your yes counts for the crew once there is a price for you."
                )
            }
            if offer.can?.works == true { buttons.disabled(model.busy != nil).opacity(isSaying ? 0.6 : 1) }
            // Under the box: it stays where it was tapped.
            if let works = offer.works { CrewDayWords(text: works.text) }
        }
    }

    @ViewBuilder
    private func opened(_ day: CrewDayProposalDTO.OpenDay) -> some View {
        if let visit = day.bookingId {
            PrimaryButton(title: "Open my visit") { open(.crewDay(.visit(id: visit))) }
                .accessibilityIdentifier("crewDay.offer.visit")
        } else if reservation?.status == "assigned" {
            CrewDayWords(text: "This day is open already. A crew is checking your reservation, so to book this one you leave that first.")
        } else if reservation != nil {
            CrewDayWords(text: "This day is open already. If you book it, your reservation ends.")
            GhostButton(title: "Check and reserve") { check(day) }
                .accessibilityLabel("Check and reserve: \(which)")
                .accessibilityIdentifier("crewDay.offer.openDay")
        } else {
            CrewDayWords(text: "You confirm the day, the work and the total there, if you like.")
            PrimaryButton(title: "Check and reserve") { check(day) }
                .accessibilityLabel("Check and reserve: \(which)")
                .accessibilityIdentifier("crewDay.offer.openDay")
        }
    }

    private func check(_ day: CrewDayProposalDTO.OpenDay) {
        open(.crewDay(.invitation(code: day.code, via: .request)))
    }

    private var buttons: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            CrewDayChoice(title: "Works for me", isBox: true, isOn: offer.works != nil) {
                say(CrewDayWorksBody(isOn: offer.works == nil), done: offer.works == nil ? "Saved. Nothing is booked." : "Taken back.")
            }
            .accessibilityLabel("Works for me: \(which)")
            .accessibilityIdentifier("crewDay.offer.works")
            if let works = offer.works {
                CrewDayIconButton(title: "My first choice", icon: works.isFirst ? .starFill : .star, isOn: works.isFirst) {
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
            let isThere = model.request?.pool == nil
                || model.request?.offers.contains { $0.id == offer.id && $0.can?.works == true } == true
            // Where the offer went away with it, the reason stays at the top of the page: there is nothing left here to read it by.
            // It names the offer then, or it would seem to speak of the ones that are still there.
            let words = isThere ? problem : "\(which): \(problem)"
            model.toast = ToastMessage(text: words, kind: .error)
            guard model.request?.pool != nil else { return }
            model.problem = isThere ? nil : words
        }
    }
}
