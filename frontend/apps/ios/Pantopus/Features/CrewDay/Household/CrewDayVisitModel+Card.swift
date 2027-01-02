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

private extension CrewDayVisitDTO {
    /// Completed work can still be paid when new reservations are closed. A walk-up must already have joined.
    var canReviewExistingCard: Bool {
        switch status {
        case "payment_failed": !hasWalkUp || walkUp?.state == "joined"
        case "booked", "on_the_way": !hasWalkUp && paidRoutes?.open == true
        default: false
        }
    }

    /// This exception starts a new typed setup only where the same numbered, payable action still exists.
    var offersTypedEntry: Bool {
        guard isGuest == false, !day.id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              visit.date?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false, !state.key.isEmpty,
              canReviewExistingCard, !waitsForBank, problem?.status != "open", tries?.contains("card") == true,
              actions.filter({ $0.key == "fix_card" }).count == 1, !actions.contains(where: { $0.key == "approve_extra" }),
              let terms = yes?.card, terms.totalCents > 0, terms.currency == "usd",
              !terms.shown.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !terms.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }
        if let pay, pay.with != "pay" || pay.totalCents != terms.totalCents { return false }
        return agreement != nil
    }

    func stillOffersTypedEntry(after shown: Self) -> Bool {
        offersTypedEntry && shown.offersTypedEntry && id == shown.id && day.id == shown.day.id && status == shown.status &&
            visit == shown.visit && yes?.card == shown.yes?.card && bank == shown.bank && pay == shown.pay &&
            agreement == shown.agreement && walkUp == shown.walkUp &&
            actions.first { $0.key == "fix_card" } == shown.actions.first { $0.key == "fix_card" }
    }
}

extension CrewDayVisitModel {
    /// Accepts the quote on the page, for the total it shows, with a card saved for it.
    func reserve(_ terms: CrewDayVisitDTO.ReservationTerms, mayArrange: Bool?) async {
        guard let quote = terms.quote, isFree, stillOffered(terms) else { return }
        let visitId = id
        let wanted: @MainActor () -> Bool = { self.stillOffered(terms) }
        let revision = quote.addsTax ? quote.packageRevision : nil
        let booking = await card.run(visitId: visitId, isWanted: wanted, packageRevision: revision) { setupId in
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
        "CARD_DECLINED", "PAYMENT_METHOD_INVALID", "TIME_TAKEN", "NO_TIME_TODAY", "TRY_CLOSED", "TRY_CHANGED",
        "CARD_STATUS_ONLY", "WALLET_NOT_HERE", "WALLET_FORM_OLD"
    ]

    /// Another card, with the yes to the terms that stood beside the button; none for a server that asks for none.
    func changeCard(_ yes: CrewDayYes?) async {
        guard await readyToChangeCard(yes) else { return }
        let (visitId, wasAsking, isDue) = (id, visit?.isAskingCard == true, visit?.status == "payment_failed")
        // A hold is noted where the server takes its number. An older one takes the same tap once more, and so does a card that
        // went out without a number before: it never gets one.
        let (key, isNumbered) = (isDue ? "card" : "hold", visit?.tries?.contains("card") == true && !card.wentOutPlain)
        guard let presented = visit, canReviewCard(presented) else { return }
        cardTerms.cardNow = nil
        let opened = card.opening
        var away = CrewDayAway.count()
        let isWanted: @MainActor () -> Bool = {
            self.identity.isCurrent && self.sheet == .card && self.card.opening == opened && self.visit == presented &&
                presented.id == visitId
        }
        let bank = isDue || isNumbered ? bank(key) : plainHoldBank()
        let booking = await card.run(visitId: visitId, isWanted: isWanted, bank: bank, changingCard: true) { setupId in
            let tap = CrewDayEndpoints.card(visit: visitId, .init(setupIntentId: setupId, yes: yes))
            away = CrewDayAway.count()
            self.leaveOlderCard()
            let request = isDue || isNumbered ? try self.noted(key, tap, isPlain: !isNumbered) : tap
            self.card.sentChange(setupId, isPlain: !isNumbered)
            return try await self.told(self.sendCard(request, for: presented, isPlainHold: !isDue && !isNumbered))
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
            if isWanted(), away == CrewDayAway.count(), let mark = directWalletRefusal(error),
               await reviewTypedEntry(from: presented, after: mark) { return }
            return await cardStatusOnly(visible: isWanted(), says: CrewDayTryDTO.from(error)?.text)
        }
        let isOpen = card.lastError.map(leavesOpen) ?? (isDue && came == nil && card.bankSaidYes && booking?.status == "payment_failed")
        if isOpen {
            // No second try stands beside those words.
            cardTerms.isShut = true
            await lost(card.lastError)
            sheet = nil
            return
        }
        if await holdWasHeard(booking) { return }
        let said = noted == nil ? nil : came
        if let error = card.lastError { refused(error) } else { ended(came) }
        if card.lastError is CrewDayNotStarted, card.problem == nil {
            // The server had heard of the bank's yes before this page was back: the visit says how it stands.
            await readAgain()
            sheet = nil
            stepped += 1
        } else if let booking {
            took(booking, done: nil)
            problem = afterBank(card.problem) ?? words(of: said)
        } else if card.lastError != nil, pending != nil || Self.refused.contains(card.refusal ?? "") {
            let refusal = card.refusal ?? ""
            cardTerms.cardNow = card.lastError.flatMap(Self.cardNow)
            firstPaid = card.lastError.flatMap(Self.firstPayment)
            // The card's own refusal says nothing against the terms. After a noted tap they count only once they are read anew.
            cardTerms.isOld = pending != nil || !["CARD_DECLINED", "PAYMENT_METHOD_INVALID"].contains(refusal)
            cardTerms.isShut = ["HOLD_CHANGING", "HOLD_STAYS"].contains(refusal) || pending?.waitsForPage == false
            await readTerms(leaves: yes != nil || wasAsking)
        }
    }

    /// A hold's card without a number leaves a mark on the device first, which goes with its answer.
    private func sendCard(_ tap: Endpoint, for shown: CrewDayVisitDTO, isPlainHold: Bool) async throws -> CrewDayVisitAnswer {
        if isPlainHold { CrewDayUnsure.keepPlainCard(for: shown) }
        do {
            let answer: CrewDayVisitAnswer = try await APIClient.shared.request(tap, expectedSessionGeneration: identity.session)
            if isPlainHold { CrewDayUnsure.forgetPlainCard(for: shown.id) }
            return answer
        } catch {
            // A clear no is an answer too.
            let isNo = CrewDayErrors.code(error) != nil && !CrewDayErrors.leavesOpen(error) && !CrewDayErrors.isBusy(error)
            if isPlainHold, isNo { CrewDayUnsure.forgetPlainCard(for: shown.id) }
            throw error
        }
    }

    /// The home chose another card instead of finishing the one before: that one's note goes first.
    private func leaveOlderCard() {
        if let older = pending, older.leavesOtherCard { answered(older) }
    }

    private func readyToChangeCard(_ yes: CrewDayYes?) async -> Bool {
        guard let shown = visit, canReviewCard(shown) else { return false }
        if card.sentPlain || CrewDayUnsure.hasPlainCard(for: id) || pending?.leavesOtherCard == true {
            guard await readBeforeAnother(yes, shown) else { return false }
        }
        guard card.needsTypedReview else { return true }
        guard let now = visit, card.isChosen, let yes, CrewDayYes(now.yes?.card) == yes else {
            closeCardReview()
            return false
        }
        return await reviewTypedEntry(from: now)
    }

    /// No other tap came between: only the refused one, or one that leaves the home another card.
    private func isAlone(_ mark: CrewDayUnsure?) -> Bool {
        let kept = CrewDayUnsure.kept(for: id)
        if let mark { return pending == nil && noted == mark && kept == mark }
        return noted == nil && pending?.leavesOtherCard ?? true && kept?.leavesOtherCard ?? true
    }

    /// An earlier card may have gone through without a word. The visit is read first, and a yes to what stood there before never
    /// goes out for anything else.
    private func readBeforeAnother(_ yes: CrewDayYes?, _ shown: CrewDayVisitDTO) async -> Bool {
        cardTerms.isReading = true
        let isRead = await readAgain()
        cardTerms.isReading = false
        guard identity.isCurrent, sheet == .card else { return false }
        guard isRead, let now = visit else {
            cardTerms.isOld = true
            card.problem = "We couldn't check your visit, so nothing was sent. Check again first."
            return false
        }
        if now.status == shown.status, now.agreement == shown.agreement, now.isAskingCard == shown.isAskingCard,
           now.pay == shown.pay, CrewDayYes(now.yes?.card) == yes, now.mayChangeCard { return canReviewCard(now) }
        cardTerms = CrewDayCardTerms(now)
        if now.mayChangeCard, yes == nil || now.yes?.card != nil {
            card.problem = "This visit changed, so nothing was sent. Check what it asks for now."
        } else {
            sheet = nil
            problem = "This visit changed meanwhile, so nothing was sent. The page shows how it stands."
        }
        return false
    }

    private func closeCardReview() {
        sheet = nil
        problem = "Check the latest visit before using another card."
    }

    private func canReviewCard(_ shown: CrewDayVisitDTO) -> Bool {
        identity.isCurrent && sheet == .card && isFree && visit == shown && shown.id == id && shown.mayChangeCard &&
            !cardTerms.isReading && !cardTerms.isOld && !cardTerms.isShut && noted == nil && mayUseAnotherCard
    }

    /// Nothing of an earlier tap is in the way of a card.
    var mayUseAnotherCard: Bool {
        (unsure == nil || unsure?.leavesOtherCard == true) && CrewDayUnsure.kept(for: id).map(\.leavesOtherCard) ?? true
    }

    func chooseCard(for shown: CrewDayVisitDTO) async {
        guard canReviewCard(shown) else { return }
        if card.needsTypedReview, await !reviewTypedEntry(from: shown) { return }
        guard let current = visit, canReviewCard(current) else { return }
        await card.choose(visitId: id) {
            self.identity.isCurrent && self.sheet == .card && self.visit == current && self.id == current.id && self.mayUseAnotherCard
        }
    }

    /// Only the direct reply to the original card request can offer this. Status reads never can.
    private func directWalletRefusal(_ error: any Error) -> CrewDayUnsure? {
        guard !card.needsTypedReview, case .clientError(status: 422, _) = error as? APIError,
              card.refusal == "WALLET_NOT_HERE", let mark = noted, mark.isMine, mark.isNumbered, mark.isCardChange,
              let attempt = CrewDayTryDTO.from(error), attempt.isOf(mark.id),
              attempt.known, attempt.outcome == "refused", attempt.again else { return nil }
        return mark
    }

    /// Read after the refusal, again before setup, and on the household's separate consent tap.
    /// Keep the old number under way throughout the first read so no other page can settle it meanwhile.
    private func reviewTypedEntry(from shown: CrewDayVisitDTO, after mark: CrewDayUnsure? = nil) async -> Bool {
        guard !cardTerms.isReading, sheet == .card, identity.isCurrent, shown.id == id,
              visit == shown, isAlone(mark) else { return false }
        let opened = card.opening
        let away = CrewDayAway.count()
        turn += 1
        let asked = turn
        cardTerms.isReading = true
        defer { if card.opening == opened { cardTerms.isReading = false } }
        let fresh: CrewDayVisitDTO?
        do {
            let answer: CrewDayVisitAnswer = try await APIClient.shared.request(
                CrewDayEndpoints.read(visit: id, fresh: true), expectedSessionGeneration: identity.session
            )
            fresh = answer.booking
        } catch {
            if denied(error) { return false }
            fresh = nil
        }
        guard identity.isCurrent, turn == asked, sheet == .card, card.opening == opened, visit == shown else { return false }
        guard !Task.isCancelled, away == CrewDayAway.count(), isAlone(mark), let fresh, fresh.stillOffersTypedEntry(after: shown) else {
            if mark == nil {
                closeCardReview()
                if let fresh { show(fresh) }
            }
            return false
        }
        if let mark {
            answered(mark)
            guard CrewDayUnsure.kept(for: id) == nil else {
                pending = CrewDayUnsure.kept(for: id)
                sheet = nil
                return false
            }
            card.requireTypedReview()
        }
        show(fresh)
        cardTerms = CrewDayCardTerms(fresh)
        return true
    }

    /// Only for a tap with a number: its own record says later how it ended.
    private func needsCardStatus(_ error: any Error) -> Bool {
        guard let mark = noted, mark.isCardChange, mark.isNumbered else { return false }
        if ["CARD_STATUS_ONLY", "WALLET_NOT_HERE"].contains(card.refusal ?? "") { return true }
        guard let attempt = CrewDayTryDTO.from(error), attempt.isOf(mark.id) else { return false }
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
        if isRead, card.lastError is CrewDayNotStarted { card.problem = afterBank(card.problem) }
        guard isRead, !cardTerms.isShut, sheet == .card else { return }
        (cardTerms.now, cardTerms.isOld) = (visit?.yes?.card, false)
        // Another card isn't offered any more, or a visit today isn't asked for any more: the page says why.
        let isOver = visit?.yes == nil ? leaves && visit?.isAskingCard != true : visit?.yes?.card == nil
        if isOver {
            sheet = nil
            // The receipt says it itself.
            problem = firstPaid != nil && visit?.status == "paid" ? nil : card.problem
        }
    }

    private static func firstPayment(_ error: any Error) -> String? {
        struct Body: Decodable {
            let first: CrewDayFirstPaymentDTO?

            private enum CodingKeys: String, CodingKey {
                case first = "first_payment"
            }
        }
        return MoneyErrorBody.rawBody(of: error).flatMap { try? JSONDecoder().decode(Body.self, from: Data($0.utf8)) }?.first?.text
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
