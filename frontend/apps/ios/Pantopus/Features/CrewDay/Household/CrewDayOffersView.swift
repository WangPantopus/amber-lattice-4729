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

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ContentDetailTopBar(title: "Compare offers", onBack: onBack, action: nil, scalesType: true)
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
        .opensCrewDayAsk()
    }

    /// The server's own sentence while the crew's answer waits for Pantopus.
    private func waiting(_ offer: CrewDayProposalDTO, in request: CrewDayRequestDTO) -> String? {
        guard offer.waitsForPantopus, let note = request.answerNote, !note.isEmpty else { return nil }
        return note
    }

    @ViewBuilder
    private func sections(_ request: CrewDayRequestDTO) -> some View {
        let closed = model.phase.value?.paidRoutes?.closedText
        VStack(alignment: .leading, spacing: Spacing.s3) {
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
            } else {
                CrewDayWords(
                    text: "Choosing a crew doesn't book your visit or anyone else's. The crew first checks that it is really free. "
                        + "If it says yes, the day opens and each home checks its own price."
                )
            }
            if let closed { CrewDayQuietLine(icon: .info, text: closed) }
            CrewDayProblemNote(text: model.problem)
            let running = request.offers.filter { $0.status != "expired" }.count
            if running > 0 { CrewDayAskLine(requestId: request.id, offers: running) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .crewDaySection(.leading, 0)
        if request.offers.isEmpty {
            CrewDayPanel { CrewDayWords(text: "No offers right now. We tell you when a crew sends one.") }.crewDaySection(.leading, 1)
        }
        ForEach(Array(request.offers.enumerated()), id: \.element.id) { index, offer in
            CrewDayOfferCard(offer: offer, model: model, isClosed: closed != nil) { open(.business(username: $0)) }
                // Two across where there is room: the first beside the second, then below.
                .crewDaySection(index.isMultiple(of: 2) ? .leading : .trailing, 2 + index)
        }
    }
}

private struct CrewDayOfferCard: View {
    let offer: CrewDayProposalDTO
    let model: CrewDayRequestModel
    /// New paid bookings are closed: no crew can be asked now, and the page says so.
    let isClosed: Bool
    let onCrew: @MainActor (String) -> Void

    private var isEnded: Bool {
        offer.status == "expired"
    }

    private var name: String {
        offer.crew?.name ?? "this crew"
    }

    var body: some View {
        CrewDayPanel(identifier: "crewDay.offer") {
            if let crew = offer.crew { CrewDayCrewLine(crew: crew, onOpen: opener(crew)) }
            if let recommended = offer.recommendedText { CrewDayChip(text: recommended, tone: "info") }
            if isEnded { CrewDayChip(text: "This offer has ended", tone: "neutral") }
            CrewDayWhen(text: "\(offer.dateText), \(offer.windowText)", isOff: isEnded)
            CrewDayRows(rows: rows)
            if let ends = offer.expiresText, offer.status == "pending" { CrewDayQuietLine(icon: .clock, text: ends) }
            if let note = offer.note, !note.isEmpty { CrewDayWords(text: "\u{201C}\(note)\u{201D}") }
            if let prep = offer.prepNote, !prep.isEmpty { CrewDayLabelled(label: "Before the visit:", text: prep) }
            if !offer.fitsMyHome { CrewDayQuietLine(icon: .info, text: "This day doesn't reach your home, or isn't in a month you chose.") }
            if let from = offer.chooseText { CrewDayQuietLine(icon: .clock, text: from) }
            buttons
        }
    }

    private func opener(_ crew: CrewDayCrewDTO) -> (@MainActor () -> Void)? {
        guard let username = crew.username, !username.isEmpty else { return nil }
        return { onCrew(username) }
    }

    /// That there is none is the crew's word to give. Without it only this is sure: the prices hold none.
    private var tax: String {
        if offer.taxIncluded { return "Included in these prices" }
        guard let notTaxed = offer.notTaxed else { return "Not in these prices" }
        return notTaxed ? "The crew says this work isn't taxed" : "The crew hasn't said yet"
    }

    /// The same lines in the same order on every offer, so they can be compared.
    private var rows: [CrewDayRows.Row] {
        var rows = (offer.priceOptions + offer.addOns.map(extra)).map { price in
            CrewDayRows.Row(label: price.label, value: price.priceCents.map(CrewDayMoney.text) ?? "Private price", isStrong: false)
        }
        if offer.priceOptions.contains(where: { $0.priceCents != nil }) {
            rows.append(.init(label: "Tax", value: tax))
        }
        rows.append(.init(label: "Needs", value: offer.needsText))
        if !offer.included.isEmpty { rows.append(.init(label: "Included", value: offer.included.joined(separator: ", "))) }
        rows.append(.init(label: "Not included", value: offer.excluded.isEmpty ? "Nothing named" : offer.excluded.joined(separator: ", ")))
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
