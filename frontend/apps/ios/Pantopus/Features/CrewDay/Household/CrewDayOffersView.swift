//
//  CrewDayOffersView.swift
//  Pantopus
//
//  The crews' offers side by side. Choosing one opens nothing and books nobody: that crew then checks its calendar, and only
//  its yes opens a day. The other offers stay until they run out.
//

import SwiftUI

struct CrewDayOffersView: View {
    @State private var model: CrewDayRequestModel
    private let onBack: @MainActor () -> Void
    private let open: CrewDayOpen

    init(requestId: String, onBack: @escaping @MainActor () -> Void, open: @escaping CrewDayOpen) {
        _model = State(initialValue: CrewDayRequestModel(id: requestId))
        self.onBack = onBack
        self.open = open
    }

    /// This home reserved: the page holds only what isn't part of that.
    private var isBeside: Bool {
        model.request?.reservation?.isWaiting == true
    }

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: isBeside ? "Other offers" : "Compare offers", onBack: onBack, action: nil, scalesType: true)
            if let request = model.request {
                CrewDayColumns(onRefresh: model.load) { sections(request) }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "These offers aren't here any more") { await model.load() }
            }
        }
        .readsAgain(every: .seconds(30)) { await model.load() }
        .crewDayToast($model.toast)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.offers")
    }

    /// The server's own sentence while the crew's answer waits for Pantopus.
    private func waiting(_ offer: CrewDayProposalDTO, in request: CrewDayRequestDTO) -> String? {
        guard offer.waitsForPantopus, let note = request.answerNote, !note.isEmpty else { return nil }
        return note
    }

    @ViewBuilder
    private func sections(_ request: CrewDayRequestDTO) -> some View {
        // A street that shares its offers says for each crew whether it can be booked.
        let closed = request.pool == nil ? model.phase.value?.paidRoutes?.closedText : nil
        let offers = model.offers(of: request)
        VStack(alignment: .leading, spacing: Spacing.s3) {
            if isBeside {
                CrewDayHeading(text: "Other offers on your street")
                CrewDayWords(text: "They aren't part of your reservation. A yes here books nothing.")
            } else {
                intro(request)
            }
            if let closed { CrewDayQuietLine(icon: .info, text: closed) }
            CrewDayProblemNote(text: model.problem)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .crewDaySection(.leading, 0)
        if offers.isEmpty {
            CrewDayPanel {
                CrewDayWords(text: isBeside ? "No other offers right now." : "No offers right now. We tell you when a crew sends one.")
            }
            .crewDaySection(.leading, 1)
        }
        if !offers.contains(where: { $0.openDay != nil }) { matching(offers, of: request).crewDaySection(.leading, 1) }
        lists(offers, of: request, isClosed: closed != nil)
    }

    /// Where the street stands, and what a yes means here.
    @ViewBuilder
    private func intro(_ request: CrewDayRequestDTO) -> some View {
        let openDays = request.offers.count { $0.openDay != nil }
        if let day = request.offer {
            CrewDayStateCard(tone: "good", title: request.statusText, words: request.answerNote ?? "") {
                PrimaryButton(title: "Check my price") { open(.crewDay(.invitation(code: day.code, via: .request))) }
            }
        } else if let checking = request.offers.first(where: { $0.status == "chosen" }) {
            CrewDayStateCard(
                tone: "info",
                title: "\(checking.crew?.name ?? "The crew") is checking its calendar",
                words: (waiting(checking, in: request) ?? "Nothing is booked and no money moves.")
                    + (request.offers.count > 1 ? " The other offers stay until they end." : ""),
                deadline: checking.confirmByText.map { "They answer by \($0)" }
            )
        } else if request.pool != nil {
            // A day that opened comes first: there is something to do there, and only there.
            if openDays == 0 { CrewDayWorksIntro(request: request) } else {
                CrewDayHeading(text: openDays == 1 ? "A day is open" : "Days that are open")
            }
        } else {
            CrewDayWords(
                text: "Choosing a crew doesn't book your visit or anyone else's. The crew first checks that it is really free. "
                    + "If it says yes, the day opens and each home checks its own price."
            )
        }
    }

    /// Above the offers that it is about.
    @ViewBuilder
    private func matching(_ offers: [CrewDayProposalDTO], of request: CrewDayRequestDTO) -> some View {
        if canReserve(request), offers.filter({ $0.can?.reserve == true }).count > 1 {
            CrewDayPanel(title: "Don't want to wait for one crew?") {
                CrewDayWords(text: "Say which of these days are fine, and Pantopus puts you with one of them.", isQuiet: true)
                GhostButton(title: "Let Pantopus match me") { open(.crewDay(.reservation(requestId: request.id))) }
                    .accessibilityIdentifier("crewDay.offers.match")
            }
        }
    }

    /// Open days first in a street that shares its offers. Beside a reservation nothing between them asks for a yes.
    @ViewBuilder
    private func lists(_ offers: [CrewDayProposalDTO], of request: CrewDayRequestDTO, isClosed: Bool) -> some View {
        let openDays = offers.filter { $0.openDay != nil }
        let running = offers.filter { $0.openDay == nil }
        if request.pool != nil, !openDays.isEmpty {
            cards(openDays, of: request, isClosed: false, from: 2)
            if !running.isEmpty {
                if !isBeside {
                    VStack(alignment: .leading, spacing: Spacing.s3) { CrewDayWorksIntro(request: request) }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .crewDaySection(.leading, 20)
                    matching(running, of: request).crewDaySection(.leading, 21)
                }
                cards(running, of: request, isClosed: false, from: 22)
            }
        } else {
            cards(offers, of: request, isClosed: isClosed, from: 2)
        }
    }

    /// One reservation at a time: while one stands, nothing else is offered for reserving.
    private func canReserve(_ request: CrewDayRequestDTO) -> Bool {
        request.reservation == nil || request.reservation?.status == "ended"
    }

    private func cards(_ offers: [CrewDayProposalDTO], of request: CrewDayRequestDTO, isClosed: Bool, from order: Int) -> some View {
        ForEach(Array(offers.enumerated()), id: \.element.id) { index, offer in
            CrewDayOfferCard(
                offer: offer,
                model: model,
                requestId: canReserve(request) ? request.id : nil,
                isClosed: isClosed,
                isPooled: request.pool != nil,
                reservation: isBeside ? request.reservation : nil,
                open: open
            )
            // Two across where there is room: the first beside the second, then below.
            .crewDaySection(index.isMultiple(of: 2) ? .leading : .trailing, order + index)
        }
    }
}

private struct CrewDayOfferCard: View {
    let offer: CrewDayProposalDTO
    let model: CrewDayRequestModel
    /// Nil while nothing can be reserved here.
    let requestId: String?
    /// New paid bookings are closed: no crew can be asked now, and the page says so.
    let isClosed: Bool
    let isPooled: Bool
    let reservation: CrewDayRequestDTO.Reservation?
    let open: CrewDayOpen

    private var isEnded: Bool {
        offer.status == "expired"
    }

    private var name: String {
        offer.crew?.name ?? "this crew"
    }

    var body: some View {
        CrewDayPanel(identifier: "crewDay.offer") {
            if let crew = offer.crew { CrewDayCrewLine(crew: crew, onOpen: opener(crew)) }
            if isPooled, let day = offer.openDay {
                CrewDayChip(text: day.bookingId == nil ? "Open for booking" : "Reserved", tone: "good")
            }
            if let recommended = offer.recommendedText {
                // In a shared street it says that the date suits others too, not that the crew is praised.
                CrewDayChip(text: isPooled ? "Works for other homes too" : recommended, tone: "info")
            }
            if isEnded { CrewDayChip(text: "This offer has ended", tone: "neutral") }
            CrewDayWhen(text: "\(offer.dateText), \(offer.windowText)", isOff: isEnded)
            CrewDayRows(rows: rows)
            if let ends = offer.expiresText, offer.status == "pending" { CrewDayQuietLine(icon: .clock, text: ends) }
            if let note = offer.note, !note.isEmpty { CrewDayWords(text: "\u{201C}\(note)\u{201D}") }
            if let prep = offer.prepNote, !prep.isEmpty { CrewDayLabelled(label: "Before the visit:", text: prep) }
            if !offer.fitsMyHome { CrewDayQuietLine(icon: .info, text: "This day doesn't reach your home, or isn't in a month you chose.") }
            if let requestId, offer.can?.reserve == true {
                GhostButton(title: "Reserve") { open(.crewDay(.reservation(requestId: requestId, offerId: offer.id))) }
                    .accessibilityLabel("Reserve \(name), \(offer.dateText)")
                    .accessibilityIdentifier("crewDay.offer.reserve")
            }
            if isPooled {
                CrewDayWorksForMe(offer: offer, model: model, open: open, reservation: reservation)
            } else {
                if let from = offer.chooseText { CrewDayQuietLine(icon: .clock, text: from) }
                buttons
            }
        }
    }

    private func opener(_ crew: CrewDayCrewDTO) -> (@MainActor () -> Void)? {
        guard let username = crew.username, !username.isEmpty else { return nil }
        return { open(.business(username: username)) }
    }

    /// That there is none is the crew's word to give. Without it only this is sure: the prices hold none.
    private var tax: String {
        if offer.taxIncluded { return "Included in these prices" }
        guard let notTaxed = offer.notTaxed else { return "Not in these prices" }
        return notTaxed ? "The crew says this work isn't taxed" : "The crew hasn't said yet"
    }

    /// The same lines in the same order on every offer, so they can be compared.
    private var rows: [CrewDayRows.Row] {
        // This home is on that day: what it pays stands with its visit, and may be more than the list says.
        var rows = offer.openDay?.bookingId == nil ? prices : []
        rows.append(.init(label: "Needs", value: offer.needsText))
        if !offer.included.isEmpty { rows.append(.init(label: "Included", value: offer.included.joined(separator: ", "))) }
        rows.append(.init(label: "Not included", value: offer.excluded.isEmpty ? "Nothing named" : offer.excluded.joined(separator: ", ")))
        rows.append(.init(label: "Rain date", value: offer.rainDate.map { "\($0.dateText), \($0.windowText)" } ?? "None offered"))
        return rows
    }

    private var prices: [CrewDayRows.Row] {
        let rows = (offer.priceOptions + offer.addOns.map(extra)).map { price in
            CrewDayRows.Row(label: price.label, value: price.priceCents.map(CrewDayMoney.text) ?? "Private price", isStrong: false)
        }
        return offer.priceOptions.contains { $0.priceCents != nil } ? rows + [.init(label: "Tax", value: tax)] : rows
    }

    private func extra(_ price: CrewDayProposalDTO.Price) -> CrewDayProposalDTO.Price {
        var price = price
        price.label = "Extra: \(price.label)"
        return price
    }

    @ViewBuilder private var buttons: some View {
        if offer.can?.choose == true, !isClosed {
            PrimaryButton(title: "Ask \(name) to confirm", isLoading: model.busy == offer.id, isEnabled: model.busy == nil) {
                await model.run(offer.id, CrewDayEndpoints.offer(offer.id, "choose"), done: "Asked. Nothing is booked yet.")
            }
            .accessibilityIdentifier("crewDay.offer.choose")
        }
        if offer.can?.recommend == true {
            CrewDayIconButton(
                title: offer.recommendedByMe ? "You recommend this" : "Recommend this one",
                icon: offer.recommendedByMe ? .checkCircle : .thumbsUp,
                isBusy: model.busy == "recommend \(offer.id)"
            ) {
                Task { await model.run("recommend \(offer.id)", CrewDayEndpoints.recommend(offer: offer.id, !offer.recommendedByMe)) }
            }
            .disabled(model.busy != nil)
            .accessibilityIdentifier("crewDay.offer.recommend")
        }
        if offer.can?.changeMind == true {
            CrewDayQuietButton(title: "I changed my mind", isBusy: model.busy == "mind") {
                Task { await model.run("mind", CrewDayEndpoints.offer(offer.id, "change-mind"), done: "Nobody is chosen now.") }
            }
            .accessibilityIdentifier("crewDay.offer.changeMind")
        }
        if offer.can?.askAgain == true {
            GhostButton(title: "Ask if they're still free", isLoading: model.busy == "again \(offer.id)", isEnabled: model.busy == nil) {
                await model.run(
                    "again \(offer.id)",
                    CrewDayEndpoints.offer(offer.id, "ask-again"),
                    done: "Asked. A yes comes as a new offer."
                )
            }
            .accessibilityIdentifier("crewDay.offer.askAgain")
        } else if isEnded, offer.askedAgain {
            CrewDayWords(text: "You asked if they're still free. A yes comes as a new offer.", isQuiet: true)
        }
    }
}
