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
    /// The order this home tapped; nil for the page as it stands. It isn't kept.
    @State private var order: String?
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
                CrewDayColumns(onRefresh: model.refresh) { sections(request) }
            } else {
                CrewDayPhaseNote(phase: model.phase, gone: "These offers aren't here any more") { await model.load() }
            }
        }
        .readsAgain(every: .seconds(30)) { await model.load() }
        .crewDayToast($model.toast)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("crewDay.offers")
        .opensCrewDayAsk()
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
        let openDays = offers.filter { $0.openDay != nil }
        VStack(alignment: .leading, spacing: Spacing.s3) {
            intro(request, openDays: openDays.count)
            if let closed { CrewDayQuietLine(icon: .info, text: closed) }
            if let fit = request.fitOrder, !fit.orders.isEmpty { CrewDayOfferOrder(fit: fit, order: $order) }
            CrewDayProblemNote(text: model.problem)
            let running = offers.filter { $0.status != "expired" }.count
            if running > 0 { CrewDayAskLine(requestId: request.id, offers: running) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .crewDaySection(.leading, 0)
        if offers.isEmpty {
            CrewDayPanel {
                CrewDayWords(text: isBeside ? "No other offers right now." : "No offers right now. We tell you when a crew sends one.")
            }
            .crewDaySection(.leading, 1)
        }
        if openDays.isEmpty { matching(offers, of: request).crewDaySection(.leading, 1) }
        let running = offers.filter { $0.openDay == nil }
        if request.pool != nil, !openDays.isEmpty {
            cards(openDays, of: request, isClosed: false, from: 2)
            if !running.isEmpty {
                // Beside a reservation nothing between them asks for a yes.
                if !isBeside {
                    VStack(alignment: .leading, spacing: Spacing.s3) { CrewDayWorksIntro(request: request) }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .crewDaySection(.leading, 20)
                    matching(running, of: request).crewDaySection(.leading, 21)
                }
                beside(request, 21)
                cards(running, of: request, isClosed: false, from: 22)
            }
        } else {
            beside(request, 1)
            cards(offers, of: request, isClosed: closed != nil, from: 2)
        }
    }

    /// Where the street stands, and what a yes means here.
    @ViewBuilder
    private func intro(_ request: CrewDayRequestDTO, openDays: Int) -> some View {
        if isBeside {
            CrewDayHeading(text: "Other offers on your street")
            CrewDayWords(text: "They aren't part of your reservation. A yes here books nothing.")
        } else if let day = request.offer {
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
        if canReserve(request), offers.count(where: { $0.can?.reserve == true }) > 1 {
            CrewDayPanel(title: "Don't want to wait for one crew?") {
                CrewDayWords(text: "Say which of these days are fine, and Pantopus puts you with one of them.", isQuiet: true)
                GhostButton(title: "Let Pantopus match me") { open(.crewDay(.reservation(requestId: request.id))) }
                    .accessibilityIdentifier("crewDay.offers.match")
            }
        }
    }

    /// One reservation at a time: while one stands, nothing else is offered for reserving.
    private func canReserve(_ request: CrewDayRequestDTO) -> Bool {
        (request.reservation?.status ?? "ended") == "ended"
    }

    /// Beside the introduction where there is room, between it and the offers on a phone.
    @ViewBuilder
    private func beside(_ request: CrewDayRequestDTO, _ order: Int) -> some View {
        if let beside = compared(request) { CrewDaySideBySide(beside: beside).crewDaySection(.trailing, order) }
    }

    /// What stands side by side: nothing where only one offer can be compared.
    private func compared(_ request: CrewDayRequestDTO) -> CrewDayBesideDTO? {
        guard var beside = request.beside else { return nil }
        let shown = Set(model.offers(of: request).map(\.id))
        beside.offers = inChosenOrder(beside.offers.filter { shown.contains($0.id) }, of: request)
        return beside.offers.count > 1 ? beside : nil
    }

    private func cards(_ offers: [CrewDayProposalDTO], of request: CrewDayRequestDTO, isClosed: Bool, from start: Int) -> some View {
        ForEach(Array(inChosenOrder(offers, of: request).enumerated()), id: \.element.id) { index, offer in
            CrewDayOfferCard(
                offer: offer,
                reason: request.fitOrder?.reasons.first { $0.offerId == offer.id },
                model: model,
                requestId: canReserve(request) ? request.id : nil,
                isClosed: isClosed,
                isPooled: request.pool != nil,
                reservation: isBeside ? request.reservation : nil,
                open: open
            )
            // Two across where there is room. Beside a comparison they keep to their own column: else one lands far below it.
            .crewDaySection(compared(request) == nil && !index.isMultiple(of: 2) ? .trailing : .leading, start + index)
        }
    }

    /// The server's order for the choice; what it doesn't name (an offer that ended, an open day) keeps its place after those.
    private func inChosenOrder<Offer: Identifiable<String>>(_ offers: [Offer], of request: CrewDayRequestDTO) -> [Offer] {
        guard let ids = request.fitOrder?.orders.first(where: { $0.key == order })?.ids else { return offers }
        let place = Dictionary(ids.enumerated().map { ($0.element, $0.offset) }) { first, _ in first }
        return offers.enumerated()
            .sorted { (place[$0.element.id] ?? ids.count, $0.offset) < (place[$1.element.id] ?? ids.count, $1.offset) }
            .map(\.element)
    }
}

/// The server's orders. None is marked until this home taps one; a tap on the marked one puts the page back as it was.
private struct CrewDayOfferOrder: View {
    let fit: CrewDayFitDTO
    @Binding var order: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            ChipPicker(
                options: fit.orders.map { .init(id: $0.key, label: $0.label) },
                selection: $order,
                identifier: "crewDay.offers.order"
            )
            if let chosen = fit.orders.first(where: { $0.key == order }), !chosen.text.isEmpty {
                CrewDayWords(text: chosen.text, isQuiet: true)
            }
            if !fit.text.isEmpty { CrewDayWords(text: fit.text, isQuiet: true) }
        }
    }
}

private struct CrewDayOfferCard: View {
    let offer: CrewDayProposalDTO
    /// Why it fits this home, or why not; nil where the server says nothing.
    let reason: CrewDayFitDTO.Reason?
    let model: CrewDayRequestModel
    /// Nil while nothing can be reserved here.
    let requestId: String?
    /// New paid bookings are closed: no crew can be asked now, and the page says so.
    let isClosed: Bool
    let isPooled: Bool
    /// What this home reserved and waits for; nil without that.
    let reservation: CrewDayRequestDTO.Reservation?
    let open: CrewDayOpen

    private var isEnded: Bool {
        offer.status == "expired"
    }

    /// This home has its visit on that day: what it costs stands on the visit's own page, and may be another sum than the list's.
    private var isReserved: Bool {
        offer.openDay?.bookingId != nil
    }

    /// This home's own price stands large on the card, its tax with it.
    private var saysOwnPrice: Bool {
        !isReserved && offer.priceText?.isEmpty == false
    }

    /// The only price there is needn't be said twice. "Private quote" or "From $185" above says something else than a listed sum, and
    /// that one stays.
    private var isSaid: Bool {
        guard saysOwnPrice, offer.priceOptions.count == 1, let only = offer.priceOptions.first else { return false }
        let isSum = ["$", "About $"].contains { offer.priceText?.hasPrefix($0) == true }
        return (only.priceCents != nil) == isSum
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
            if saysOwnPrice { CrewDayPriceForMe(offer: offer) }
            CrewDayWhen(text: "\(offer.dateText), \(offer.windowText)", isOff: isEnded)
            // The same quiet line whether it fits or not: the home may still choose that offer.
            if let why = reason?.text, !why.isEmpty {
                CrewDayQuietLine(icon: .home, text: why)
                    .accessibilityIdentifier("crewDay.offer.reason")
            }
            CrewDayRows(rows: rows)
            if let ends = offer.expiresText, offer.status == "pending" { CrewDayQuietLine(icon: .clock, text: ends) }
            if let note = offer.note, !note.isEmpty { CrewDayWords(text: "\u{201C}\(note)\u{201D}") }
            if let prep = offer.prepNote, !prep.isEmpty { CrewDayLabelled(label: "Before the visit:", text: prep) }
            // A reason says it in full.
            if !offer.fitsMyHome, reason?.text == nil {
                CrewDayQuietLine(icon: .info, text: "This day doesn't reach your home, or isn't in a month you chose.")
            }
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
        if (offer.priceOptions + offer.addOns).contains(where: \.addsTax) { return "Depends on your address" }
        if offer.taxIncluded { return "Included in these prices" }
        guard let notTaxed = offer.notTaxed else { return "Not in these prices" }
        return notTaxed ? "The crew says this work isn't taxed" : "The crew hasn't said yet"
    }

    /// The same lines in the same order on every offer, so they can be compared.
    private var rows: [CrewDayRows.Row] {
        let prices = isReserved ? [] : (isSaid ? [] : offer.priceOptions) + offer.addOns.map(extra)
        var rows = prices.map { price in
            CrewDayRows.Row(label: price.label, value: price.priceText ?? "Private price", isStrong: false)
        }
        if !isReserved, !isSaid || !offer.addOns.isEmpty, offer.priceOptions.contains(where: { $0.priceCents != nil }) {
            rows.append(.init(label: "Tax", value: tax))
        }
        rows.append(.init(label: "Needs", value: offer.needsText))
        if !offer.included.isEmpty { rows.append(.init(label: "Included", value: offer.included.joined(separator: ", "))) }
        rows.append(.init(label: "Not included", value: offer.excluded.isEmpty ? "Nothing named" : offer.excluded.joined(separator: ", ")))
        if offer.outsideOnly { rows.append(.init(label: "At home", value: "You don't need to be there")) }
        rows.append(.init(label: "Rain date", value: offer.rainDate.map { "\($0.dateText), \($0.windowText)" } ?? "None offered"))
        return rows
    }

    private func extra(_ price: CrewDayProposalDTO.Price) -> CrewDayProposalDTO.Price {
        var price = price
        price.label = "Extra: \(price.label)"
        return price
    }

    @ViewBuilder private var buttons: some View {
        if offer.can?.choose == true, !isClosed {
            PrimaryButton(title: "Ask \(name) to confirm", isLoading: model.busy == offer.id, isEnabled: model.busy == nil) {
                await model.press(offer.id, CrewDayEndpoints.offer(offer.id, "choose"), done: "Asked. Nothing is booked yet.")
            }
            .accessibilityIdentifier("crewDay.offer.choose")
        }
        if offer.can?.recommend == true {
            CrewDayIconButton(
                title: offer.recommendedByMe ? "You recommend this" : "Recommend this one",
                icon: offer.recommendedByMe ? .checkCircle : .thumbsUp,
                isBusy: model.busy == "recommend \(offer.id)"
            ) {
                Task {
                    await model.press("recommend \(offer.id)", CrewDayEndpoints.recommend(offer: offer.id, !offer.recommendedByMe))
                }
            }
            .disabled(model.busy != nil)
            .accessibilityIdentifier("crewDay.offer.recommend")
        }
        if offer.can?.changeMind == true {
            CrewDayQuietButton(title: "I changed my mind", isBusy: model.busy == "mind") {
                Task { await model.press("mind", CrewDayEndpoints.offer(offer.id, "change-mind"), done: "Nobody is chosen now.") }
            }
            .accessibilityIdentifier("crewDay.offer.changeMind")
        }
        if offer.can?.askAgain == true {
            GhostButton(title: "Ask if they're still free", isLoading: model.busy == "again \(offer.id)", isEnabled: model.busy == nil) {
                await model.press(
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
