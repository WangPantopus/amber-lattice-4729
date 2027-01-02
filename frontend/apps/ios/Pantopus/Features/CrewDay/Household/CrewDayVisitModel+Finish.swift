//
//  CrewDayVisitModel+Finish.swift
//  Pantopus
//
//  The bank approved a card or a payment on its own page, and the server's word for it got lost. That check can take the payment
//  or hold the card, so it goes out again only on the person's press, beside words that say so, and only for the very card, sum
//  and hold that the bank's page was opened for.
//

import Foundation

extension CrewDayErrors {
    /// The server was too busy or too slow to look at it: no answer either.
    static func isBusy(_ error: any Error) -> Bool {
        switch error as? APIError {
        case .clientError(status: 408, _), .clientError(status: 429, _): true
        default: false
        }
    }
}

extension CrewDayVisitModel {
    /// What may be taken or held now, in the server's own sum; nil where nothing may be finished.
    var finishCents: Int? {
        unsure.flatMap { cents(of: $0) }
    }

    private func cents(of mark: CrewDayUnsure) -> Int? {
        guard mark.finishes || asksOnceMore == mark.id, let visit, mark.isAbout(visit), CrewDayUnsure.asks(visit) else { return nil }
        let sum: Int? = switch mark.key {
        case "approve_extra": visit.extra.map { $0.additionalCents ?? $0.amountCents }
        // The hold alone: the agreement's total can have an extra in it that is held apart.
        case _ where mark.isHold: visit.yes?.card?.totalCents
        default: visit.pay?.totalCents ?? visit.yes?.card?.totalCents
        }
        return sum.flatMap { $0 > 0 ? $0 : nil }
    }

    /// The bank's page closed with a yes: the note says so from now on, also after the app was closed.
    func bankAnswered(_ mark: CrewDayUnsure) {
        guard card.bankSaidYes, var sure = noted, sure.id == mark.id else { return }
        sure.bankSaidYes = true
        sure.update(for: id)
        noted = sure
    }

    /// A change of the hold on a server without numbers: nothing is noted before the bank's page, and its yes is.
    func plainHoldBank() -> CrewDayCardFlow.Bank {
        { visit, open in
            await open()
            let shown = visit.yes?.card?.shown
            let check = CrewDayEndpoints.cardCheck(visit: self.id, shown: shown)
            guard self.card.bankSaidYes, shown?.isEmpty == false,
                  let request = try? self.noted("hold", check, isApproval: true, of: visit), let mark = self.noted else {
                return try await APIClient.shared.request(
                    CrewDayEndpoints.cardCheck(visit: self.id), expectedSessionGeneration: self.identity.session
                )
            }
            self.bankAnswered(mark)
            return try await self.told(APIClient.shared.request(
                self.passOn(mark, request), expectedSessionGeneration: self.identity.session
            ))
        }
    }

    /// Whether the server closed this number before the bank's word arrived, and allows another tap for the same card and sum.
    func serverClosed(_ mark: CrewDayUnsure) async -> Bool {
        let answer: CrewDayVisitAnswer? = try? await APIClient.shared.request(
            CrewDayEndpoints.settle(visit: id, number: mark.id), expectedSessionGeneration: identity.session
        )
        guard let answer, identity.isCurrent, mark.isMine, answer.booking.id == id, CrewDayUnsure.kept(for: id) == nil,
              mark.asksBankAgain(answer.attempt, answer.booking) else { return false }
        show(answer.booking)
        return true
    }

    /// The first check after the bank's yes was answered, and the visit still asks for a card: both ways stand on the page.
    func holdWasHeard(_ booking: CrewDayVisitDTO?) async -> Bool {
        guard let mark = noted, mark.finishes, mark.key == "hold", !(card.lastError is CrewDayNotStarted) else { return false }
        if let booking {
            (pending, pendingWords, noted) = (mark, nil, nil)
            took(booking, done: nil)
            heard(mark, says: nil)
        } else if let error = card.lastError, CrewDayErrors.code(error) != nil {
            (pending, pendingWords, noted) = (mark, nil, nil)
            await readAgain()
            heard(mark, says: CrewDayErrors.message(error))
        } else {
            return false
        }
        sheet = nil
        stepped += 1
        return true
    }

    /// The server answered. The note goes with a visit that has its hold or another bill by now, and stays beside one that still
    /// asks for the same. False where nothing here says the server's words.
    @discardableResult
    private func heard(_ mark: CrewDayUnsure, says text: String?) -> Bool {
        guard pending?.id == mark.id, mark.key != "approve_extra" else { return false }
        if mark.key != "hold", !mark.isAbout(visit) {
            // While its card is being asked the visit has no code to compare, and nothing else may pay.
            guard mark.canTell(visit) else { return false }
            answered(mark)
            problem = text
            return true
        }
        var mark = mark
        mark.isHeard = true
        mark.update(for: id)
        (pending, pendingWords) = (mark, text)
        return true
    }

    /// "Finish": the visit is read first. One that is paid or held by then, or asks for another card, ends it, and nothing is sent.
    /// `agreed` is the sum that stood beside the press. Without one it was only a look, and the sum is shown before anything is sent.
    func finish(_ old: CrewDayUnsure, agreed: Int?) async {
        var mark = old
        // A read that fails sends nothing, and leaves both ways as they were.
        (pending, pendingWords) = (mark, nil)
        guard await readAgain(), pending?.id == mark.id else {
            if pending == nil { stepped += 1 }
            return
        }
        guard let visit, let now = cents(of: mark) else {
            if mark.canTell(visit), !mark.isAbout(visit) {
                // The bank's word was about another card or hold: nothing of it is left to ask.
                answered(mark)
                stepped += 1
            } else if !mark.finishes {
                unheard(mark)
            }
            return
        }
        guard agreed == now else { return }
        if mark.isHeard {
            // No other card beside it until this press has its answer.
            mark.isHeard = false
            mark.update(for: id)
            pending = mark
        }
        turn += 1
        CrewDayUnsure.went(nil, mark)
        defer { CrewDayUnsure.went(mark, nil) }
        do {
            let check = CrewDayEndpoints.cardCheck(visit: id, shown: visit.yes?.card?.shown).leaves(with: mark, of: id)
            let answer: CrewDayVisitAnswer = try await APIClient.shared.request(check, expectedSessionGeneration: identity.session)
            CrewDayUnsure.went(mark, nil)
            guard pending?.id == mark.id, identity.isCurrent, answer.booking.id == id else { return }
            show(answer.booking)
            stepped += 1
            heard(mark, says: nil)
        } catch {
            CrewDayUnsure.went(mark, nil)
            guard !denied(error), pending?.id == mark.id else { return }
            await finishRefused(mark, error)
        }
    }

    /// Nobody heard of a yes from the bank, and the visit was just read. Where it still asks for the same card and sum, another
    /// card is a way on, and so is the same one once more.
    private func unheard(_ mark: CrewDayUnsure) {
        guard let visit, mark.isAbout(visit), CrewDayUnsure.asks(visit) else {
            pendingWords = "We still don't know. \(mark.please) Check again in a few minutes."
            return
        }
        // "Finish" beside it: this line alone.
        asksOnceMore = mark.id
        guard mark.key != "approve_extra" else {
            pendingWords = mark.onceMoreWords
            return
        }
        var mark = mark
        mark.isHeard = true
        mark.update(for: id)
        (pending, pendingWords) = (mark, nil)
    }

    /// The server's no to it. Without one the note stays as it is, and "Finish" alone.
    private func finishRefused(_ mark: CrewDayUnsure, _ error: any Error) async {
        if CrewDayErrors.leavesOpen(error) || CrewDayErrors.isBusy(error) { return }
        let words = CrewDayErrors.message(error)
        if mark.key != "approve_extra", CrewDayErrors.code(error) != nil {
            await readAgain()
            if heard(mark, says: words) || mark.key == "hold" || visit?.state.tone == "good" { return }
        }
        if !words.isEmpty { toast = ToastMessage(text: words, kind: .error) }
    }
}
