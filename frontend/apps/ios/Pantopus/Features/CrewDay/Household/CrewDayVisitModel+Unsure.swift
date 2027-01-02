//
//  CrewDayVisitModel+Unsure.swift
//  Pantopus
//
//  A tap that takes money and whose answer got lost. Nobody knows yet whether it went through, so nothing pays again until the
//  server says that it still waits: not after a while, not after a failed read, and not after the app was closed.
//

import Foundation

/// The tap never left this device.
struct CrewDayNotStarted: Error {
    var words = "This couldn't start, because your phone couldn't save it first. Nothing was sent."

    /// Another window has a tap of this visit on its way, or one whose end nobody knows.
    static let another = CrewDayNotStarted(words: "Another step for this visit is still being checked. Nothing was sent.")
    /// Nothing is left to send: the server has heard it already. No fault, so nothing is said.
    static let heard = CrewDayNotStarted(words: "")
    /// The server gave no code to compare, so nobody can say whether it is still the same card.
    static let unmatched = CrewDayNotStarted(
        words: "We couldn't match your bank's answer to this card, so it wasn't used. The page shows how your visit stands."
    )
    /// Something of the visit became another while the bank's page was open.
    static let overtaken = CrewDayNotStarted(words: "This visit changed meanwhile. The page shows how it stands.")
}

/// A request with the number of its tap beside what it says.
private struct CrewDayTry: Encodable {
    let body: (any Encodable & Sendable)?
    let number: UUID

    private enum CodingKeys: String, CodingKey {
        case number = "try_id"
    }

    func encode(to encoder: any Encoder) throws {
        try body?.encode(to: encoder)
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(number.uuidString.lowercased(), forKey: .number)
    }
}

extension Endpoint {
    /// Leaves only while the note of this very tap is on the device, for the person who is signed in. Asked last, right before
    /// it goes: whoever signed out meanwhile took the note along.
    func leaves(with note: CrewDayUnsure, of visit: String) -> Endpoint {
        let said: (any Encodable & Sendable)? = note.isNumbered ? CrewDayTry(body: body, number: note.id) : body
        return Endpoint(method: method, path: path, query: query, body: said, headers: headers, timeout: timeout) {
            guard CrewDayUnsure.kept(for: visit)?.id == note.id else { throw CrewDayNotStarted() }
        }
    }
}

private extension CrewDayTryDTO {
    var endsCardChange: Bool {
        known && ["paid", "held", "done", "declined", "refused", "needs_bank", "void"].contains(outcome)
    }
}

extension CrewDayVisitModel {
    /// A tap whose end nobody knows, while the visit asks for money or a card. Nothing pays meanwhile.
    var unsure: CrewDayUnsure? {
        guard let pending, let visit, identity.isCurrent,
              pending.needsCardStatus || CrewDayUnsure.asks(visit) || !visit.instead.isEmpty else { return nil }
        return pending
    }

    /// A tap that takes money, written down first. Nothing goes out where that can't be done.
    /// `older` is the tap it follows: the bank's approval takes the place of the one that led to it.
    /// `of` is the visit it is about, where the page doesn't show that one yet.
    func noted(
        _ key: String,
        _ endpoint: Endpoint,
        isApproval: Bool = false,
        isPlain: Bool = false,
        after older: UUID? = nil,
        of other: CrewDayVisitDTO? = nil
    ) throws -> Endpoint {
        turn += 1
        let mark = CrewDayUnsure(key: key, visit: other ?? visit, isApproval: isApproval, isPlain: isPlain)
        guard mark.keep(for: id, after: older) else {
            guard let another = CrewDayUnsure.kept(for: id), another.id != older else { throw CrewDayNotStarted() }
            if noted == nil { (pending, pendingWords) = (another, nil) }
            throw CrewDayNotStarted.another
        }
        noted = mark
        // Its note took the older one's place on the device, so the page speaks of this tap alone.
        if let older, pending?.id == older { (pending, pendingWords) = (nil, nil) }
        return endpoint.leaves(with: mark, of: id)
    }

    /// The bank wants the household itself to approve it. Its page opens only with a note of its own on the device, in place of
    /// the first tap's, which is over with that.
    func bank(_ key: String) -> CrewDayCardFlow.Bank {
        { visit, open in
            let endpoint = CrewDayEndpoints.cardCheck(visit: self.id, shown: visit.yes?.card?.shown)
            let check = try self.noted(key, endpoint, isApproval: true, after: self.noted?.id, of: visit)
            guard let mark = self.noted else { throw CrewDayNotStarted() }
            CrewDayUnsure.atBank.insert(mark.id)
            await open()
            CrewDayUnsure.atBank.remove(mark.id)
            self.bankAnswered(mark)
            return try await self.told(APIClient.shared.request(self.passOn(mark, check)))
        }
    }

    /// The bank's page is back. The visit is read first: its word is about one card and one hold, and never goes out for another.
    /// Its tap may have been settled meanwhile, where somebody checked again on another page. A yes of the bank still has to reach
    /// the server then, but only on a new press beside the sum. Never for another person, and never past another tap.
    func passOn(_ mark: CrewDayUnsure, _ check: Endpoint) async throws -> Endpoint {
        guard mark.isMine else { throw CrewDayNotStarted.overtaken }
        let isRead = await readAgain()
        let stands = CrewDayUnsure.kept(for: id)?.id == mark.id
        // Nobody can say which card it is about now: "Check again" reads it.
        if !isRead, stands { throw CrewDayOpenEnd(text: nil) }
        guard isRead, mark.isMine, let visit, mark.isAbout(visit) else {
            // The server often hears of the bank's yes before this page is back. Then nothing waits, and the visit says so itself.
            if isRead, visit.map(CrewDayUnsure.asks) == false { throw CrewDayNotStarted.heard }
            throw mark.canTell(visit) ? CrewDayNotStarted.overtaken : CrewDayNotStarted.unmatched
        }
        if stands { return check }
        guard card.bankSaidYes else { throw CrewDayNotStarted.overtaken }
        // Gone from this device says nothing of why. It may be finished only where the server closed this very number.
        if mark.isNumbered, await !serverClosed(mark) { throw CrewDayNotStarted.overtaken }
        var mark = mark
        mark.bankSaidYes = true
        guard mark.keep(for: id) else { throw CrewDayNotStarted.another }
        noted = nil
        (pending, pendingWords, asksOnceMore) = (mark, mark.onceMoreWords, mark.id)
        // Nothing is sent, and the page says it with the sum and "Finish".
        throw CrewDayNotStarted.heard
    }

    /// Nothing is left to wait for: this tap's note goes, here and on the device. Any other one stays.
    func answered(_ mark: CrewDayUnsure) {
        mark.forget(for: id)
        if noted?.id == mark.id { noted = nil }
        if pending?.id == mark.id { (pending, pendingWords) = (nil, nil) }
    }

    /// The tap has no end yet, and its bank has answered for it since, or not any more: once the report is closed it may be charged.
    /// Kept only as it stands on the device.
    private func heardFromBank(_ attempt: CrewDayTryDTO?) {
        guard let attempt, var mark = pending, attempt.isOf(mark.id) else { return }
        let hasAnswered = attempt.bankAnswered == true
        guard hasAnswered != (mark.bankAnswered == true) else { return }
        mark.bankAnswered = hasAnswered
        mark.update(for: id)
        if let there = CrewDayUnsure.kept(for: id), there.id == mark.id { pending = there }
    }

    /// The note stays: this one, or the one that stands on the device by now.
    private func stands(_ mark: CrewDayUnsure, _ text: String?) {
        noted = nil
        if let there = CrewDayUnsure.kept(for: id), there.id != mark.id {
            (pending, pendingWords) = (there, nil)
        } else {
            (pending, pendingWords) = mark.isMine || mark.isUnreadable ? (mark, text) : (nil, nil)
        }
    }

    /// Before the visit is read: what another window of it learned meanwhile. A note that is gone went with a visit, and this
    /// page goes by the one that is read now.
    func catchUp() {
        guard let mark = pending else { return }
        if let there = CrewDayUnsure.kept(for: id), there.id == mark.id {
            if there.isOver || there.statusOnly || there.bankAnswered != mark.bankAnswered { pending = there }
        } else if mark.isGone(from: id) {
            pending?.waitsForPage = true
        }
    }

    /// The answer with the visit in it. Its end is certain. The note goes only where the server allows another tap. Else it stays
    /// on the device until the visit is paid or the server allows one: it is asked again whenever the visit is read (`settleQuietly`).
    func ended(_ attempt: CrewDayTryDTO?) {
        // Nothing went out: an older note stays as it was.
        guard let noted else { return }
        guard noted.isNumbered, attempt?.again == false else { return answered(noted) }
        isOver(noted, attempt)
    }

    /// What the server says of a tap that was answered. Where its note still stands, the panel says it, and a visit that is paid
    /// says enough itself: a question too many about it "didn't go through".
    /// `mark` is the tap, where its end was asked for later. A bank that wanted an approval wants none once another card holds.
    func words(of attempt: CrewDayTryDTO?, after mark: CrewDayUnsure? = nil) -> String? {
        if attempt?.outcome == "needs_bank", ["hold", "pay"].contains(mark?.key), visit?.state.tone == "good" { return nil }
        return unsure == nil && visit?.status != "paid" ? attempt?.text : nil
    }

    /// What was said after the bank's page closed without its yes. A later press, on another phone for instance, ends the payment
    /// that an open page is for. Where the server knows that nothing of it stands, the page says so too.
    func afterBank(_ text: String?) -> String? {
        guard let text, !text.isEmpty, !card.bankSaidYes, !text.contains("Nothing was"), let visit, visit.status == "payment_failed",
              visit.paymentNeedsApproval == true || visit.noPaymentOpen == true else { return text }
        return "\(text)\(text.hasSuffix(".") ? "" : ".") Nothing was taken for the visit itself."
    }

    /// It is only about one tap, and the visit itself stands well: another device's card came after it. Said, and no fault.
    var isNews: Bool {
        problem != nil && problem == came?.text && visit?.state.tone == "good"
    }

    /// A clear no to it. No visit comes with one, so the note stays even where another tap is allowed: until the page is read.
    func refused(_ error: any Error) {
        guard let noted else { return }
        let attempt = CrewDayTryDTO.from(error)
        isOver(noted, attempt, waitsForPage: !noted.isNumbered || attempt?.again != false)
    }

    private func isOver(_ mark: CrewDayUnsure, _ attempt: CrewDayTryDTO?, waitsForPage: Bool = false) {
        var mark = mark
        if mark.isCardChange, mark.isNumbered, let attempt, attempt.isOf(mark.id), attempt.endsCardChange {
            if attempt.outcome == "refused", !attempt.again {
                mark.statusOnly = true
            } else {
                mark.checkedCardResult = true
            }
        }
        (mark.isOver, mark.waitsForPage) = (!mark.statusOnly, waitsForPage)
        // Where that can't be written, the note stays as it was: open.
        mark.update(for: id)
        stands(mark, attempt?.text)
    }

    /// Whether an answer leaves the end of the noted tap open. One that says nothing of its number does.
    func leavesOpen(_ attempt: CrewDayTryDTO?) -> Bool {
        guard let noted, noted.isNumbered else { return false }
        guard let attempt, attempt.isOf(noted.id) else { return true }
        return noted.isCardChange ? !attempt.endsCardChange : !attempt.known
    }

    func leavesOpen(_ error: any Error) -> Bool {
        guard let noted, !(error is CrewDayNotStarted) else { return false }
        if error is CrewDayOpenEnd { return true }
        if !noted.isNumbered, noted.isApproval || noted.isPlainPay, CrewDayErrors.isBusy(error) { return true }
        if noted.isCardChange, noted.isNumbered {
            if CrewDayErrors.code(error) == "TRY_ASKED" { return true }
            switch error as? APIError {
            case .transport, .clientError(status: 408, _), .clientError(status: 429, _): return true
            default: break
            }
        }
        return noted.isNumbered ? leavesOpen(CrewDayTryDTO.from(error)) : CrewDayErrors.leavesOpen(error)
    }

    /// A refused setup isn't an answer from the bank. Only a fresh authorized visit and that tap's own status count.
    /// `text`: what the server said of a tap that ended while something else of the visit is still being asked.
    func cardStatusOnly(visible: Bool, says text: String?) async {
        guard identity.isCurrent else {
            noted = nil
            return
        }
        guard var mark = noted, mark.isCardChange, mark.isMine else { return }
        mark.statusOnly = true
        mark.update(for: id)
        stands(mark, text)
        guard visible, visit?.id == id else { return }
        await readCardStatus()
    }

    /// Beside the button that is back, where the server allows another tap by now: what became of this one.
    func wordsOnceRead(_ mark: CrewDayUnsure?) -> String? {
        guard pending == nil, let mark, let came, came.isOf(mark.id) else { return CrewDayUnsure.cardStatus }
        return words(of: came, after: mark)
    }

    /// The answer to a tap that takes money got lost, or says that nobody knows: the visit is read, and nothing here pays.
    func lost(_ error: (any Error)?, says text: String? = nil) async {
        guard let mark = noted else { return }
        problem = nil
        // The page says it, at its top.
        sheet = nil
        var said = text ?? (error as? CrewDayOpenEnd)?.text ?? error.flatMap(CrewDayTryDTO.from)?.text
        if said == nil, case .server(503, _) = error as? APIError, let error { said = CrewDayErrors.message(error) }
        stands(mark, said)
        await readAgain()
        // Its end is known by now: what became of it stands beside the button that is back.
        if pending == nil, let came, came.isOf(mark.id) { problem = words(of: came, after: mark) }
        stepped += 1
    }

    /// Other steps may finish when the visit no longer asks for them. A card change needs its own answer.
    func clearUnsure(_ visit: CrewDayVisitDTO) {
        CrewDayUnsure.forgetPlainCard(on: visit)
        // One that another page has just sent keeps its note until its own answer.
        guard let mark = pending, !mark.isUnreadable, !mark.isUnderWay else { return }
        if mark.isNumbered, mark.isCardChange {
            if mark.waitsForPage { answered(mark) }
            return
        }
        let isPaid = ["paid", "refunded"].contains(visit.status)
        // The hold that the bank approved is there, or the visit has another card: nothing is left to finish.
        let isSettled = (mark.leavesOtherCard || (mark.finishes && mark.key == "hold")) && mark.canTell(visit) && !mark.isAbout(visit)
        if mark.waitsForPage || isPaid || isSettled { return answered(mark) }
        guard !mark.isNumbered else { return }
        if visit.noPaymentOpen == true {
            answered(mark)
            let again = CrewDayUnsure.asks(visit) ? " You can try again." : ""
            if mark.isPlainPay { problem = "We see no open payment for this visit.\(again)" }
        } else if visit.status == "payment_failed", mark.isPlainPay || (mark.isApproval && !mark.isHold) {
            // That the visit asks for the payment, or doesn't, says nothing of this tap. Where the bank wants the home's approval,
            // or has it, "Pay" is the way on: the server looks for the bank's yes first, and without one asks the bank anew.
            let isKnown = visit.paymentNeedsApproval == true || visit.paymentApproved == true
            let isOver = mark.isPlainPay && isKnown && visit.payBeside("pay") != nil
            if isOver || mark.mayPayAnew(on: visit) { answered(mark) }
        } else if !mark.isOffered(by: visit) {
            answered(mark)
        }
    }

    /// Asks what became of a noted tap, once for each read of the visit and without a word, also where the page offers no payment
    /// now: else it would come up days later beside the next one. Without an answer the note stays for the next read.
    func settleQuietly(unless isBusy: () -> Bool = { false }) async {
        guard identity.isCurrent, visit?.id == id, let mark = pending, mark.isMine, mark.isNumbered, !mark.isUnderWay else { return }
        let asked = turn
        let answer: CrewDayVisitAnswer
        do {
            answer = try await APIClient.shared.request(
                CrewDayEndpoints.settle(visit: id, number: mark.id), expectedSessionGeneration: identity.session
            )
        } catch {
            // An older server knows of no numbers: the visit's own page decides.
            if !CrewDayErrors.isGone(error), denied(error) { return }
            let isLeft = asked == turn && pending == mark && CrewDayErrors.isGone(error)
            if isLeft, !mark.isCardChange, let visit, visit.tries == nil, !mark.isOffered(by: visit) { answered(mark) }
            return
        }
        // A step taken meanwhile knows better.
        guard asked == turn, pending == mark, !isBusy(), identity.isCurrent, answer.booking.id == id,
              CrewDayUnsure.kept(for: id) == mark, let attempt = answer.attempt, attempt.isOf(mark.id) else { return }
        if keepCardStatus(mark, answer) { return }
        came = attempt
        // "Another one is still under way" isn't so any more. What became of this tap still is.
        let isSaid = mark.isOver && attempt.known && attempt.again && problem != nil
        if mark.asksBankAgain(attempt, answer.booking) {
            // The bank may have the approval all the same: it is asked only on the person's press, beside what that may take.
            (asksOnceMore, pendingWords) = (mark.id, mark.onceMoreWords)
        } else if !attempt.known {
            pendingWords = attempt.text
            heardFromBank(attempt)
        } else if attempt.again {
            answered(mark)
        } else {
            isOver(mark, attempt)
        }
        show(answer.booking)
        if isSaid, pending == nil, problem != nil { problem = words(of: attempt, after: mark) }
    }

    /// A lost response can first surface here. The numbered read carries the server's words, and its note goes once the server
    /// allows another tap: nothing of this one is being asked any more.
    private func keepCardStatus(_ mark: CrewDayUnsure, _ answer: CrewDayVisitAnswer) -> Bool {
        guard mark.isCardChange, mark.isNumbered else { return false }
        var current = mark
        let attempt = answer.attempt.flatMap { $0.isOf(mark.id) ? $0 : nil }
        if let attempt, attempt.endsCardChange {
            if attempt.again { return false }
            guard mark.statusOnly || (attempt.outcome == "refused" && !attempt.again) else { return false }
            current.statusOnly = true
            current.update(for: id)
        }
        // Incomplete answers can update the visit but cannot settle this setup.
        stands(current, attempt?.text)
        show(answer.booking)
        return true
    }

    /// "Check again": what became of that very tap. It takes nothing, unless the button itself said what it may take.
    func checkPayment() async {
        guard let mark = unsure, isFree, identity.isCurrent else { return }
        let agreed = finishCents
        if !mark.mayBeAsked {
            pendingWords = "It's still on its way. \(mark.please) Check again in a moment."
            return
        }
        if mark.isApproval, !mark.isNumbered { return await checking { await finish(mark, agreed: agreed) } }
        await checking {
            let asked = turn
            let endpoint = mark.isNumbered ? CrewDayEndpoints.settle(visit: id, number: mark.id)
                : CrewDayEndpoints.read(visit: id, fresh: true)
            do {
                let answer: CrewDayVisitAnswer = try await APIClient.shared.request(endpoint, expectedSessionGeneration: identity.session)
                guard asked == turn, pending == mark, identity.isCurrent, answer.booking.id == id,
                      !mark.isNumbered || answer.attempt?.isOf(mark.id) == true,
                      mark.isUnreadable || CrewDayUnsure.kept(for: id) == mark
                else { return }
                if keepCardStatus(mark, answer) { return }
                if mark.isUnreadable {
                    // Whatever it was, the page says now how the visit stands, and another tap while one is open is refused.
                    if CrewDayUnsure.setAside(for: id) { (pending, pendingWords) = (nil, nil) }
                    show(answer.booking)
                    stepped += 1
                } else if mark.asksBankAgain(answer.attempt, answer.booking) {
                    await onceMore(mark, answer, agreed)
                } else {
                    settled(mark, answer)
                }
            } catch {
                if mark.isNumbered, CrewDayErrors.isGone(error) {
                    await readAgain()
                    guard pending?.id == mark.id else { return }
                    pendingWords = "We still don't know. \(mark.please) Check again in a few minutes."
                } else if !denied(error) {
                    toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error)
                }
            }
        }
    }

    /// The app closed before it asked how the approval went, and the bank may have it all the same. Only a press under this very
    /// sum (`agreed`) sends it; any other one shows the sum first.
    private func onceMore(_ mark: CrewDayUnsure, _ answer: CrewDayVisitAnswer, _ agreed: Int?) async {
        show(answer.booking)
        guard pending == mark else { return }
        (asksOnceMore, pendingWords) = (mark.id, mark.onceMoreWords)
        // With no sum left to name, its closed number is all there is, and the server allows the next tap.
        guard let now = finishCents else { return answered(mark) }
        if agreed == now { await checkApproval(mark) }
    }

    private func checkApproval(_ older: CrewDayUnsure) async {
        do {
            let endpoint = CrewDayEndpoints.cardCheck(visit: id, shown: visit?.yes?.card?.shown)
            let check = try noted(older.key, endpoint, isApproval: true, after: older.id)
            if older.bankSaidYes, var sure = noted {
                sure.bankSaidYes = true
                sure.update(for: id)
                noted = sure
            }
            let answer: CrewDayVisitAnswer = try await APIClient.shared.request(check)
            guard let mark = noted else { return }
            pending = mark
            settled(mark, answer)
            noted = nil
        } catch {
            _ = denied(error)
            if leavesOpen(error) { return await lost(error) }
            let went = noted != nil
            refused(error)
            if went { await readAgain() }
            if unsure == nil {
                problem = CrewDayErrors.message(error)
            } else {
                toast = ToastMessage(text: CrewDayErrors.message(error), kind: .error)
            }
        }
    }

    private func settled(_ mark: CrewDayUnsure, _ answer: CrewDayVisitAnswer) {
        let attempt = answer.attempt.flatMap { !mark.isNumbered || $0.isOf(mark.id) ? $0 : nil }
        if let attempt, attempt.known {
            if attempt.again { answered(mark) } else { isOver(mark, attempt) }
        }
        show(answer.booking)
        if unsure == nil {
            // What became of it stands beside the button that is back.
            if attempt?.again == true {
                came = attempt
                problem = words(of: attempt, after: mark)
            }
            stepped += 1
        } else {
            // One that has ended says so itself (`CrewDayUnsure.words`).
            let saysItself = attempt?.known == true || mark.isPlainPay
            let unknown = saysItself ? nil : "We still don't know. \(mark.please) Check again in a few minutes."
            pendingWords = attempt?.text ?? unknown
            heardFromBank(attempt)
        }
    }
}
