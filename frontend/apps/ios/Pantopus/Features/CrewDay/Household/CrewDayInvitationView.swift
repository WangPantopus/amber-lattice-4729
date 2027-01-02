//
//  CrewDayInvitationView.swift
//  Pantopus
//
//  One street invitation (pantopus.com/crew-day/<code>), as someone sees it after scanning a door hanger: the service,
//  the crew, the date and the price, then a price for their own home or a question. No card to ask.
//

import SwiftUI

struct CrewDayInvitationView: View {
    @State private var model: CrewDayInvitationModel
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen

    init(code: String, via: CrewDayVia?, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDayInvitationModel(code: code, via: via))
        self.onBack = onBack
        self.open = open
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Crew Day", onBack: onBack, action: nil, scalesType: true)
            if let day = model.day {
                CrewDayColumns(onRefresh: model.load) { sections(day) }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "This Crew Day isn't available") { await model.load() }
            }
        }
        // Whether a visit still fits today changes by the minute.
        .readsAgain(every: .seconds(model.day?.today == nil ? 60 : 20)) { if model.sheet == nil { await model.load() } }
        .sheet(item: $model.sheet) { sheet in
            if let day = model.day {
                switch sheet {
                case .price: CrewDayPriceSheet(day: day, model: model, onDone: opened)
                case .ask: CrewDayAskCrewSheet(day: day, model: model, onDone: opened)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.invitation")
        .opensCrewDayAsk()
    }

    private func opened(_ visit: CrewDayVisitDTO) {
        open(.crewDay(.visit(id: visit.id, reviews: true)))
    }

    // MARK: The sections

    @ViewBuilder
    private func sections(_ day: CrewDayInvitationDTO) -> some View {
        let offer = day.offer
        VStack(alignment: .leading, spacing: Spacing.s4) {
            CrewDayStreetPicture(street: "\(offer.streetLabel), \(offer.city)")
            VStack(alignment: .leading, spacing: 6) {
                Text(offer.serviceLabel)
                    .scaledFont(28, weight: .bold)
                    .foregroundStyle(Theme.Color.appText)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                CrewDayWhen(text: "\(offer.dateText), \(offer.windowText)")
            }
            // A home with its visit reads its own price there, which needn't be the one a new home sees.
            if day.viewer?.reserved != true, let price = offer.priceFrom, let cents = price.priceCents {
                self.price(price, cents, offer: offer)
                if day.availability == "open" {
                    CrewDayBothWays(compare: price.compare, of: offer.priceOptions.count > 1 ? price.label : nil)
                }
            }
            if day.availability == "open", day.viewer?.reserved != true, day.paidRoutes?.closedText == nil, let credit = day.credit {
                CrewDayCreditNotice(credit: credit)
            }
            if let today = day.today {
                CrewDayWords(text: today.untilText)
                if day.viewer?.role != "household" {
                    CrewDayStateCard(tone: today.open ? "good" : "warn", title: today.title, words: today.text) { EmptyView() }
                        .accessibilityIdentifier("crewDay.invitation.today")
                }
            } else if let card = offer.card {
                CrewDayStateCard(tone: card.tone, title: card.title, words: card.body) { EmptyView() }
            }
            if let crew = offer.crew { CrewDayCrewLine(crew: crew, onOpen: opener(of: crew)) }
        }
        .crewDaySection(.leading, 0)
        actions(day).crewDaySection(.trailing, 1)
        if offer.priceOptions.count + offer.addOns.count > 1 { prices(offer).crewDaySection(.trailing, 2) }
        CrewDayPanel(title: "What's included") {
            CrewDayChecks(items: offer.included)
            if !offer.excluded.isEmpty { CrewDayLabelled(label: "Extra:", text: offer.excluded.joined(separator: ". ") + ".") }
            if let prep = offer.prepNote, !prep.isEmpty { CrewDayLabelled(label: "Before the visit:", text: prep) }
            if let rain = offer.rainDate { CrewDayLabelled(label: "Rain date:", text: rain.text) }
            if offer.outsideOnly { CrewDayWords(text: "Outside only. You don't need to be home.", isQuiet: true) }
        }
        .crewDaySection(.trailing, 3)
        howItWorks(offer, joins: day.today?.open == true).crewDaySection(.trailing, 4)
    }

    private func opener(of crew: CrewDayCrewDTO) -> (@MainActor () -> Void)? {
        guard let username = crew.username, !username.isEmpty else { return nil }
        return { open(.business(username: username)) }
    }

    private func price(_ price: CrewDayOptionDTO, _ cents: Int, offer: CrewDayOfferDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s1) {
            let isLowest = offer.priceOptions.count > 1
            if price.addsTax {
                CrewDayEstimateText(cents: cents, isLowest: isLowest, size: 24)
            } else {
                Text((isLowest ? "From " : "") + CrewDayMoney.text(cents))
                    .scaledFont(34, weight: .bold)
                    .monospacedDigit()
                    .foregroundStyle(Theme.Color.appText)
                    .wholePrice()
            }
            CrewDayWords(text: price.label + (offer.taxIncluded && !price.addsTax ? ", including tax." : "."), isQuiet: true)
            if price.addsTax { CrewDayWords(text: CrewDayEstimate.under, isQuiet: true) }
        }
        .accessibilityElement(children: .combine)
    }

    /// Every kind of home with its price, so nobody asks only to learn what theirs would be.
    private func prices(_ offer: CrewDayOfferDTO) -> some View {
        let rows = (offer.priceOptions.map { ($0, "") } + offer.addOns.map { ($0, "Extra: ") }).map { option, before in
            let price = option.priceCents.map { option.addsTax ? CrewDayEstimate.text($0) : CrewDayMoney.text($0) }
            return CrewDayRows.Row(label: before + option.label, value: price ?? "Private quote")
        }
        let addsTax = offer.priceOptions.contains(where: \.addsTax)
        let title = offer.taxIncluded && !addsTax ? "Prices, tax included" : "Prices"
        return CrewDayPanel(title: title, identifier: "crewDay.invitation.prices") {
            CrewDayRows(rows: rows)
            if addsTax { CrewDayWords(text: CrewDayEstimate.under, isQuiet: true) }
        }
    }

    /// The crew's own page, one's own visit, or a price; then the quieter two.
    private func actions(_ day: CrewDayInvitationDTO) -> some View {
        let offer = day.offer
        let isOpen = day.availability == "open"
        let joins = day.today?.open == true
        let canPrice = isOpen || joins || (day.availability == "full" && day.today == nil)
        let isCrew = day.viewer?.role == "crew"
        let mine = day.viewer?.role == "household" ? day.viewer?.bookingId : nil
        return CrewDayPanel(identifier: "crewDay.invitation.actions") {
            if isCrew, let crew = offer.crew {
                PrimaryButton(title: "Open your Crew Day") {
                    open(.crewDay(.crewDay(businessId: crew.businessUserId, dayId: offer.id)))
                }
                .accessibilityIdentifier("crewDay.invitation.crew")
            } else if let mine {
                let all = day.viewer?.bookingIds ?? []
                PrimaryButton(title: all.count > 1 ? "Open my first visit" : "Open my visit") { open(.crewDay(.visit(id: mine))) }
                    .accessibilityIdentifier("crewDay.invitation.mine")
                ForEach(Array(all.enumerated().dropFirst()), id: \.element) { index, id in
                    GhostButton(title: "Open visit \(index + 1)") { open(.crewDay(.visit(id: id))) }
                }
                if canPrice, !all.isEmpty {
                    CrewDayQuietButton(title: "Check another home") { model.open(.price) }
                        .accessibilityIdentifier("crewDay.invitation.another")
                }
            } else if canPrice {
                PrimaryButton(title: isOpen || joins ? "Check my price" : "Join the waitlist") { model.open(.price) }
                    .accessibilityIdentifier("crewDay.invitation.price")
                VStack(spacing: 2) {
                    if let line = day.bookByLine, !line.isEmpty {
                        Text(line)
                            .scaledFont(14, weight: .semibold)
                            .foregroundStyle(Theme.Color.appText)
                            .accessibilityIdentifier("crewDay.invitation.bookBy")
                    }
                    Text(joins ? "No card needed to check. A visit today needs one." : "No card needed to check. Pay after the work.")
                        .scaledFont(13).foregroundStyle(Theme.Color.appTextSecondary)
                }
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity)
                if let closed = day.paidRoutes?.closedText { CrewDayQuietLine(icon: .info, text: closed) }
                CrewDayByItself(way: day.byItself)
            } else {
                CrewDayByItself(way: day.byItself, isMain: true)
            }
            if !isCrew, day.today?.open == false {
                let ask: @MainActor () -> Void = {
                    open(.crewDay(.ask(businessId: offer.crew?.businessUserId, crewName: offer.crew?.name)))
                }
                // One main button: the way by itself where there is one.
                Group {
                    if mine == nil, day.byItself != nil {
                        GhostButton(title: "Ask for another day", action: ask)
                    } else {
                        PrimaryButton(title: "Ask for another day", action: ask)
                    }
                }
                .accessibilityIdentifier("crewDay.invitation.otherDay")
            }
            // A home with a visit asks there.
            if !isCrew, mine == nil, day.viewer?.mayAsk == true {
                CrewDayAskLine(dayId: offer.id, question: "What do I get, and until when?")
            }
            CrewDayBeside(alignment: .center) {
                if !isCrew, mine == nil, !["cancelled", "fell_through"].contains(day.availability) {
                    CrewDayIconButton(title: "Ask the crew", icon: .messageCircle) { model.open(.ask) }
                        .accessibilityIdentifier("crewDay.invitation.ask")
                }
                if canPrice { CrewDayShareButton(offer: offer, title: "Share") }
            }
        }
    }

    private func howItWorks(_ offer: CrewDayOfferDTO, joins: Bool) -> some View {
        CrewDayPanel(title: "How it works") {
            ForEach(Array([
                "Get your own price. Your address stays between you, the crew and Pantopus.",
                joins
                    ? "Join with a card. It's held right away, not charged, and only then you have a visit."
                    : offer.holdText.map { "Reserve with a card. \($0) A hold isn't a charge." }
                    ?? "Reserve with a card. It's held 24 to 48 hours before the visit, not charged.",
                "Look at the photos after the work. You're charged when you say it looks good, or a day later if nothing's wrong."
            ].enumerated()), id: \.offset) { index, words in
                HStack(alignment: .firstTextBaseline, spacing: Spacing.s2) {
                    Text("\(index + 1).").scaledFont(14.5, weight: .semibold).foregroundStyle(Theme.Color.appText)
                    CrewDayWords(text: words)
                }
                .accessibilityElement(children: .combine)
            }
            CrewDayWords(
                text: "Cancel free any time before the crew starts. If a neighbor cancels, your price stays the same.",
                isQuiet: true
            )
            CrewDayWords(
                text: "\(offer.crew?.name ?? "The crew") does the work. Pantopus takes the payment for the crew and helps if "
                    + "something goes wrong.",
                isQuiet: true
            )
        }
    }
}

/// The street an invitation opens on: a drawing of homes and a van. It is the same for every day: it never shows which
/// homes booked, and it isn't a picture of the street.
struct CrewDayStreetPicture: View {
    let street: String

    var body: some View {
        Color.clear
            .frame(maxWidth: .infinity)
            .aspectRatio(2.6, contentMode: .fit)
            .overlay(alignment: .bottom) {
                Image("CrewDayStreet", bundle: Theme.bundle).resizable().scaledToFill().accessibilityHidden(true)
            }
            .clipShape(RoundedRectangle(cornerRadius: Radii.xl2, style: .continuous))
            .overlay(alignment: .topLeading) {
                HStack(spacing: 6) {
                    Icon(.mapPin, size: 15, color: Theme.Color.primaryInk)
                    Text(street).scaledFont(13, weight: .semibold).foregroundStyle(Theme.Color.appText)
                }
                .padding(.horizontal, Spacing.s3)
                .padding(.vertical, 6)
                .background(Theme.Color.appSurface.opacity(0.94), in: RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
                .padding(Spacing.s3)
                .accessibilityElement(children: .combine)
            }
    }
}

// MARK: - Its two sheets

private struct CrewDayPriceSheet: View {
    let day: CrewDayInvitationDTO
    let model: CrewDayInvitationModel
    let onDone: (CrewDayVisitDTO) -> Void
    @State private var details: CrewDayHomeDetailsModel

    init(day: CrewDayInvitationDTO, model: CrewDayInvitationModel, onDone: @escaping (CrewDayVisitDTO) -> Void) {
        self.day = day
        self.model = model
        self.onDone = onDone
        _details = State(initialValue: CrewDayHomeDetailsModel(offer: day.offer, today: day.today, packages: day.packages))
    }

    /// A price comes of it, not a place in line.
    private var isOpen: Bool {
        day.availability == "open" || day.today?.open == true
    }

    private var button: String {
        if !isOpen || details.selectedOption?.open == false { return "Join the waitlist" }
        return details.priced != nil && details.priced?.priceCents == nil
            ? "Request my quote" : "Continue"
    }

    var body: some View {
        CrewDaySheet(
            title: isOpen ? "Check my price" : "Join the waitlist",
            line: "\(day.offer.title), \(day.offer.dateText)",
            holdsWork: !details.optionId.isEmpty || !details.typed.isEmpty || !details.answers.said.isEmpty || !details.note.isEmpty,
            isBusy: model.isSending,
            detents: [.large],
            onClose: model.close
        ) {
            CrewDayHomeDetails(model: details)
        } dock: {
            CrewDayPriceDock(
                model: details,
                title: button,
                problem: model.problem,
                isSending: model.isSending,
                identifier: "crewDay.price.send"
            ) { if let visit = await model.send(details.body) { onDone(visit) } }
        }
    }
}

private struct CrewDayAskCrewSheet: View {
    let day: CrewDayInvitationDTO
    let model: CrewDayInvitationModel
    let onDone: (CrewDayVisitDTO) -> Void
    @State private var question = ""
    @State private var missing: String?

    private var crew: String {
        day.offer.crew?.name ?? "the crew"
    }

    var body: some View {
        CrewDaySheet(
            title: "Ask \(crew)",
            line: "\(day.offer.title), \(day.offer.dateText)",
            holdsWork: !question.isEmpty,
            isBusy: model.isSending,
            onClose: model.close
        ) {
            CrewDayTextBox(
                label: "Your question",
                text: $question,
                placeholder: "Do I need to be home for the visit?",
                problem: missing,
                limit: 1000,
                lines: 3...8,
                identifier: "crewDay.ask.question"
            )
            CrewDayProblemNote(text: model.problem)
            PrimaryButton(title: "Send my question", isLoading: model.isSending) {
                let words = question.trimmingCharacters(in: .whitespacesAndNewlines)
                missing = words.isEmpty ? "Write your question." : nil
                if missing == nil, let visit = await model.send(CrewDayDetailsBody(message: words)) { onDone(visit) }
            }
            .accessibilityIdentifier("crewDay.ask.send")
            CrewDayWords(text: "Private between you and \(crew). Only an approved quote can set a price.", isQuiet: true)
        }
    }
}
