//
//  CrewDayVisitModel+Card.swift
//  Pantopus
//
//  Another card for a visit, with the home's yes to exactly the terms that stood beside the button.
//

import Foundation

/// The terms the card sheet shows. They are the sheet's own: whatever the page reads meanwhile doesn't change them under a finger.
struct CrewDayCardTerms {
    /// Nil where the server asks for no yes.
    var now: CrewDayYesTerms?
    /// The server refused what is shown, and what stands now couldn't be read yet: no yes to it is sent again.
    var isOld = false
    /// Read right now, after a refusal.
    var isReading = false
    /// An earlier hold is being let go, or stays for this visit: no card can be used here now.
    var isShut = false
    /// The card the visit has now, after a tap that another card overtook.
    var cardNow: String?

    init(_ visit: CrewDayVisitDTO? = nil) {
        now = visit?.yes?.card
    }
}

extension CrewDayVisitDTO {
    /// A server that knows of the yes names each way it takes a card now. An older one only shows its buttons.
    var mayChangeCard: Bool {
        !waitsForBank && (yes == nil || yes?.card != nil)
    }
}

extension CrewDayVisitModel {
    /// Accepts the quote on the page, for the total it shows, with a card saved for it.
    func reserve(_ terms: CrewDayVisitDTO.ReservationTerms, mayArrange: Bool?) async {
        guard let quote = terms.quote, isFree, stillOffered(terms) else { return }
        let visitId = id
        let wanted: @MainActor () -> Bool = { self.stillOffered(terms) }
        let booking = await card.run(visitId: visitId, isWanted: wanted) { setupId in
            guard self.stillOffered(terms) else { throw CancellationError() }
            return try await APIClient.shared.request(CrewDayEndpoints.reserve(visit: visitId, CrewDayReserveBody(
                quoteNo: quote.no,
                packageRevision: quote.packageRevision,
                totalCents: quote.totalCents,
                consent: true,
                setupIntentId: setupId,
                mayArrange: mayArrange
            )))
        }
        if let error = card.lastError, denied(error) { return }
        if let booking {
            stepped += 1
            took(booking, done: nil)
        } else if card.problem != nil || card.lastError != nil {
            let changed = card.refusal == "QUOTE_CHANGED"
            termsAreOld = await !readAgain()
            if changed || !stillOffered(terms) {
                card.forget()
                sheet = nil
                problem = card.problem
            }
        }
        if booking != nil { problem = card.problem }
    }

    private func stillOffered(_ terms: CrewDayVisitDTO.ReservationTerms) -> Bool {
        sheet == .reserve && !termsAreOld && visit?.id == id && visit?.canReserve == true && visit?.reservationTerms == terms
    }

    /// The refusal may mean that the terms, or the visit, are others by now. None of them asked the bank for a hold that stands.
    private static let refused: Set<String> = [
        "CHANGED", "QUOTE_CHANGED", "REVIEW_PAYMENT", "HOLD_CHANGING", "HOLD_STAYS", "NOT_EDITABLE",
        "CARD_DECLINED", "PAYMENT_METHOD_INVALID", "TIME_TAKEN", "NO_TIME_TODAY", "TRY_CLOSED", "TRY_CHANGED"
    ]

    /// Another card, with the yes to the terms that stood beside the button; none for a server that asks for none.
    func changeCard(_ yes: CrewDayYes?) async {
        guard identity.isCurrent, sheet == .card, isFree, visit?.mayChangeCard == true,
              !cardTerms.isReading, !cardTerms.isOld, !cardTerms.isShut else { return }
        let (visitId, wasAsking, isDue) = (id, visit?.isAskingCard == true, visit?.status == "payment_failed")
        // Keep the note before sending, including on servers that do not yet take its number.
        let key = isDue ? "card" : "hold"
        guard unsure == nil, noted == nil else { return }
        cardTerms.cardNow = nil
        let presented = visit
        let isWanted: @MainActor () -> Bool = {
            self.identity.isCurrent && self.sheet == .card && self.visit == presented && presented?.id == visitId
        }
        let bank = isDue || visit?.tries?.contains("card") == true ? bank(key) : nil
        let booking = await card.run(visitId: visitId, isWanted: isWanted, bank: bank) { setupId in
            let tap = CrewDayEndpoints.card(visit: visitId, .init(setupIntentId: setupId, yes: yes))
            let request = try self.noted(key, tap)
            self.card.sentChange(setupId)
            return try await self.told(APIClient.shared.request(request, expectedSessionGeneration: self.identity.session))
        }
        guard identity.isCurrent else {
            noted = nil
            return
        }
        if let error = card.lastError, denied(error) {
            noted = nil
            return
        }
        if let error = card.lastError, needsCardStatus(error) {
            return await cardStatusOnly(visible: isWanted())
        }
        let isOpen = card.lastError.map(leavesOpen) ?? (isDue && came == nil && card.bankSaidYes && booking?.status == "payment_failed")
        if isOpen {
            // No second try stands beside those words.
            cardTerms.isShut = true
            await lost(card.lastError)
            sheet = nil
            return
        }
        if let error = card.lastError { refused(error) } else { ended(came) }
        if card.lastError is CrewDayNotStarted, card.problem == nil {
            // The server had heard of the bank's yes before this page was back: the visit says how it stands.
            await readAgain()
            sheet = nil
            stepped += 1
        } else if let booking {
            took(booking, done: nil)
            problem = card.problem ?? words(of: came)
        } else if card.lastError != nil, pending != nil || Self.refused.contains(card.refusal ?? "") {
            let refusal = card.refusal ?? ""
            cardTerms.cardNow = card.lastError.flatMap(Self.cardNow)
            // The card's own refusal says nothing against the terms. After a noted tap they count only once they are read anew.
            cardTerms.isOld = pending != nil || !["CARD_DECLINED", "PAYMENT_METHOD_INVALID"].contains(refusal)
            cardTerms.isShut = ["HOLD_CHANGING", "HOLD_STAYS"].contains(refusal) || pending?.waitsForPage == false
            await readTerms(leaves: yes != nil || wasAsking)
        }
    }

    private func needsCardStatus(_ error: any Error) -> Bool {
        guard let mark = noted, mark.isCardChange else { return false }
        if ["CARD_STATUS_ONLY", "WALLET_NOT_HERE"].contains(card.refusal ?? "") { return true }
        guard mark.isNumbered, let attempt = CrewDayTryDTO.from(error), attempt.isOf(mark.id) else { return false }
        return attempt.known && attempt.outcome == "refused" && !attempt.again
    }

    /// The refusal of a tap that another card overtook carries the visit as it is now: the sheet covers the page, so it
    /// names that card itself.
    private static func cardNow(_ error: any Error) -> String? {
        struct Body: Decodable {
            struct Agreement: Decodable {
                let cardText: String?

                private enum CodingKeys: String, CodingKey {
                    case cardText = "card_text"
                }
            }

            let cardChanged: Bool?
            let agreement: Agreement?

            private enum CodingKeys: String, CodingKey {
                case agreement
                case cardChanged = "card_changed"
            }
        }
        let body = MoneyErrorBody.rawBody(of: error).flatMap { try? JSONDecoder().decode(Body.self, from: Data($0.utf8)) }
        guard body?.cardChanged == true, let card = body?.agreement?.cardText, card != "your card" else { return nil }
        return card
    }

    /// The terms as they are now, for another tap. The reason stays beside them.
    func readTerms(leaves: Bool = true) async {
        guard !cardTerms.isReading else { return }
        cardTerms.isReading = true
        let isRead = await readAgain()
        cardTerms.isReading = false
        guard isRead, !cardTerms.isShut, sheet == .card else { return }
        (cardTerms.now, cardTerms.isOld) = (visit?.yes?.card, false)
        // Another card isn't offered any more, or a visit today isn't asked for any more: the page says why.
        let isOver = visit?.yes == nil ? leaves && visit?.isAskingCard != true : visit?.yes?.card == nil
        if isOver {
            sheet = nil
            problem = card.problem
        }
    }

    /// The terms of a yes to a date, after a refusal whose page couldn't be read.
    func readTermsAnew() async {
        guard isFree else { return }
        await checking { await readAgain() }
    }

    /// An answer to a noted tap: with an open end it counts as none.
    func told(_ answer: CrewDayVisitAnswer) throws -> CrewDayVisitAnswer {
        came = answer.attempt
        if leavesOpen(answer.attempt) { throw CrewDayOpenEnd(text: answer.attempt?.text) }
        return answer
    }
}

/// The server took the tap, and nobody knows its end yet.
struct CrewDayOpenEnd: Error {
    let text: String?
}
