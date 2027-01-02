//
//  HoldPermissionModel.swift
//  Pantopus
//
//  The two yeses of a buyer (`docs/product/deal-agent/13-spending-rules.md`, sections 2 to 5): "Reserve one match for me", and, apart
//  from it, "Allow one automatic hold" on one card. For one search, once. Each time it opens nothing is chosen, the exact words stand
//  before the proof, and nothing is told as allowed before the server says so.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class HoldPermissionModel {
    enum Stage: Equatable {
        case reading, ready, unread(String), gone
    }

    enum Step {
        /// 07A, 07B, the hours over it, and the words themselves. A task has no 07A: there the first says what stands, or why
        /// nothing can.
        case reserve, payment, hours, words
    }

    enum Busy {
        case words, allowing, takingBack
    }

    let dealId: String
    private(set) var stage = Stage.reading
    private(set) var sheet: HoldPermissionSheet?
    var step = Step.reserve
    /// Their two taps. Neither is remembered from last time.
    var reserves = false
    var holds = false
    var cardId: String?
    /// Dollars as they are typed: they can choose less, never more.
    var perPurchase = ""
    var month = ""
    /// The default, until they choose others. Nil before anything was read.
    private(set) var hours: HoldHours?
    /// The hours while they are being chosen. They count once they are saved.
    var draft = HoldHoursDraft.usual
    var isChoosingCard = false
    /// Something is allowed already, and they want to allow something else.
    var isChanging = false
    private(set) var words: HoldPermissionWords?
    /// What the words were written for: a card and its limits, or asking before any hold.
    private var chosen: HoldPermissionBody?
    private(set) var busy: Busy?
    private(set) var refusal: String?
    /// The row a refusal is about.
    private(set) var refusedField: String?
    @ObservationIgnored private let api: APIClient
    @ObservationIgnored private let prove: @MainActor () async throws -> HoldProof

    init(
        dealId: String,
        api: APIClient = .shared,
        prove: @escaping @MainActor () async throws -> HoldProof = { try await AuthManager.shared.proveForHold() }
    ) {
        self.dealId = dealId
        self.api = api
        self.prove = prove
    }

    // MARK: Reading

    func read() async {
        if sheet == nil { stage = .reading }
        do {
            let fresh: HoldPermissionSheet = try await api.request(DealEndpoints.holdPermission(dealId: dealId))
            take(fresh)
            stage = .ready
        } catch APIError.notFound {
            // Turned off, or the search is gone.
            sheet = nil
            stage = .gone
        } catch {
            guard !Task.isCancelled else { return }
            if sheet == nil { stage = .unread(DealWords.reading(error)) }
        }
    }

    /// The first time everything stands as it was offered, but for the two yeses. Read again, what was typed stays.
    private func take(_ fresh: HoldPermissionSheet) {
        let isFirst = sheet == nil
        // What was missing is there now: it opens as if nothing had been.
        let isFree = sheet?.blocked != nil && fresh.blocked == nil && step == .reserve
        sheet = fresh
        if isFirst {
            perPurchase = DealMoney.typed(cents: fresh.hold.perPurchase.cents)
            month = DealMoney.typed(cents: fresh.hold.month.cents)
            hours = fresh.hold.hours.hours
        }
        if isFirst || isFree { step = firstStep } else if step == .payment, fresh.isTask, fresh.blocked != nil { step = .reserve }
        // The card stands in sight and in the words. One that can't be used is never the one that is chosen.
        if card?.can != true { cardId = fresh.hold.cards.first(where: \.can)?.id }
    }

    /// For a task the first yes was the level, so it opens on the booking, unless one stands or none can be.
    private var firstStep: Step {
        guard let sheet, sheet.reserve == nil else { return .reserve }
        return sheet.given == nil && sheet.blocked == nil ? .payment : .reserve
    }

    /// "Allow something else instead".
    func startChange() {
        edited()
        isChanging = true
        if sheet?.reserve == nil { step = .payment }
    }

    var card: HoldPermissionSheet.Card? {
        sheet?.hold.cards.first { $0.id == cardId }
    }

    // MARK: What can't be

    /// Said at its row, as soon as it is typed. The server says the same, and has the last word.
    func problem(_ field: String) -> String? {
        if refusedField == field { return refusal }
        guard let hold = sheet?.hold else { return nil }
        switch field {
        case "per_purchase_cents": return Self.problem(perPurchase, hold.perPurchase)
        case "month_cents":
            if let words = Self.problem(month, hold.month) { return words }
            // The purchase says its own mistake: the month is right then.
            guard Self.problem(perPurchase, hold.perPurchase) == nil,
                  let month = DealMoney.cents(typed: month), let one = DealMoney.cents(typed: perPurchase) else { return nil }
            let words = sheet?.labels?.tooLittle ?? "The month can\u{2019}t be less than one purchase."
            return month < one ? words : nil
        default: return nil
        }
    }

    private static func problem(_ typed: String, _ amount: HoldPermissionSheet.Amount) -> String? {
        guard let cents = DealMoney.cents(typed: typed), cents >= 100 else { return "Say how much, at least $1." }
        guard let most = amount.mostCents, cents > most else { return nil }
        return "At most \(DealMoney.text(cents: most))."
    }

    /// What the button waits for, once the hold itself was chosen.
    var waitsFor: String? {
        if let none = sheet?.hold.noCard { return none }
        guard card?.can == true else { return "Choose a card first." }
        return problem("per_purchase_cents") == nil && problem("month_cents") == nil ? nil : "Look at the amounts first."
    }

    /// "$270 left", under what was used this month, by the cap as it is typed. Less than one purchase says so, unless `monthLine` does.
    var leftThisMonth: String? {
        guard monthLine == nil, let used = sheet?.hold.used.cents, problem("month_cents") == nil,
              let cap = DealMoney.cents(typed: month) else { return nil }
        guard cap > used else { return "Nothing is left this month." }
        let left = DealMoney.text(cents: cap - used)
        guard let one = DealMoney.cents(typed: perPurchase), problem("per_purchase_cents") == nil, cap - used < one else {
            return "\(left) left"
        }
        return "Only \(left) is left this month."
    }

    /// What that means for a hold, over the buttons, as long as the amounts are the ones it was said for. Others get theirs with the words.
    var monthLine: String? {
        guard let hold = sheet?.hold, DealMoney.cents(typed: month) == hold.month.cents,
              DealMoney.cents(typed: perPurchase) == hold.perPurchase.cents else { return nil }
        return hold.used.line
    }

    /// Said over the buttons, like a refusal.
    func say(_ words: String) {
        (refusal, refusedField) = (words, nil)
    }

    /// Something was changed: what was refused was about something else.
    func edited() {
        (refusal, refusedField) = (nil, nil)
    }

    // MARK: The words

    /// The very words for what they chose. `withHold` false: "Ask me before any hold".
    func readWords(withHold: Bool) async {
        guard busy == nil, let sheet, let body = body(sheet, withHold: withHold) else { return }
        edited()
        busy = .words
        defer { busy = nil }
        do {
            words = try await api.request(DealEndpoints.holdPermissionWords(dealId: dealId, body: body))
            chosen = body
            step = .words
        } catch {
            await refused(error)
        }
    }

    private func body(_ sheet: HoldPermissionSheet, withHold: Bool) -> HoldPermissionBody? {
        guard withHold else { return HoldPermissionBody(revision: sheet.revision, hold: nil) }
        guard let card, card.can, let hours,
              let one = DealMoney.cents(typed: perPurchase), let month = DealMoney.cents(typed: month) else { return nil }
        return HoldPermissionBody(revision: sheet.revision, hold: .init(
            cardId: card.id, perPurchaseCents: one, monthCents: month, textVersion: sheet.hold.textVersion, hours: hours
        ))
    }

    // MARK: The yes

    /// Proves that it is them, then sends their yes with the words they read. Nil unless it is allowed now.
    func allow() async -> HoldPermission? {
        guard busy == nil, let words, var body = chosen else { return nil }
        guard NetworkMonitor.shared.isOnline else {
            refusal = DealWords.offline
            return nil
        }
        edited()
        busy = .allowing
        defer { busy = nil }
        do {
            // One proof for one try, also when the last one came to nothing.
            let proof = try await prove()
            body.textKey = words.textKey
            body.verifiedBy = proof.verifiedBy
            let answer: HoldPermissionResponse = try await api.request(
                DealEndpoints.allowHold(dealId: dealId, body: body, stepUpToken: proof.token)
            )
            return answer.permission
        } catch {
            if HoldProofWords.isAbout(error) {
                refusal = HoldProofWords.said(error, nothingDone: "Nothing is allowed yet.")
            } else {
                return await afterYes(error)
            }
        }
        return nil
    }

    /// The answer was lost, or it was a no. What stands now is read before anything is said.
    private func afterYes(_ error: any Error) async -> HoldPermission? {
        if case APIError.notFound = error {
            await read()
            return nil
        }
        // A proof is good once. When a lost request is sent twice on its way, the second one is refused although the first counted.
        let isAboutProof = DealWords.refused(error) == .person
        guard DealWords.refused(error) == nil || isAboutProof else {
            await refused(error)
            return nil
        }
        let before = sheet?.given
        let fresh: HoldPermissionSheet? = try? await api.request(DealEndpoints.holdPermission(dealId: dealId))
        guard let fresh else {
            refusal = DealWords.unsure
            return nil
        }
        if let given = fresh.given, given != before { return given }
        // It can have counted and be used already: then somebody is booked, and the page says what stands.
        if fresh.isTask, fresh.given == nil, fresh.blocked != nil {
            take(fresh)
            step = .reserve
            return nil
        }
        refusal = if isAboutProof {
            "I couldn\u{2019}t tell that it\u{2019}s you. Try again."
        } else if before == nil {
            "That didn\u{2019}t go through. Nothing is allowed yet. Try again."
        } else {
            // The same words as before: it can be the old one, or a new one with other hours.
            "I can\u{2019}t tell whether that went through. Try again: only the last one counts."
        }
        return nil
    }

    /// Said where it belongs. What changed under them is read again, and what they chose is chosen anew.
    private func refused(_ error: any Error) async {
        if case APIError.notFound = error { return await read() }
        let said = DealWords.words(for: error)
        let field = Self.field(of: error)
        switch DealWords.code(of: error) {
        case "OVER_SEARCH", "MONTH_INVALID", "HOURS_INVALID":
            step = .payment
        case "TEXT_CHANGED", "CARD_NOT_FOUND", "CARD_NOT_CREDIT":
            await read()
            step = .payment
            holds = false
        case "RESTING":
            await read()
            step = .payment
            holds = false
            // The sheet says it then, in place of the choice.
            if sheet?.hold.blocked != nil { return }
        case "SEARCH_CHANGED", "REPEATS":
            await read()
            step = firstStep
            (reserves, holds) = (false, false)
        // Somebody was chosen meanwhile, or the task says something else: read again, the page says why itself.
        case _ where sheet?.isTask == true && step != .reserve:
            await read()
            if sheet?.blocked != nil {
                step = .reserve
                return
            }
            step = .payment
        default: break
        }
        (refusal, refusedField) = (said, field)
    }

    /// The row a refusal names, and for the hours which of the two: `week` or `weekend`.
    static func field(of error: any Error, _ key: String = "field") -> String? {
        guard case let APIError.clientError(_, body) = error, let data = body?.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        return json[key] as? String
    }

    // MARK: The hours

    func openHours() {
        guard let hours else { return }
        edited()
        draft = HoldHoursDraft(hours)
        step = .hours
    }

    func saveHours() {
        hours = draft.value
        _ = goBack()
    }

    // MARK: Going back

    /// False: there is nothing before this, so the page closes.
    func goBack() -> Bool {
        edited()
        switch step {
        case .reserve: return false
        case .payment:
            // A task's page began here, unless one that stands was to be changed.
            if sheet?.reserve == nil, !isChanging { return false }
            if sheet?.reserve == nil { isChanging = false }
            step = .reserve
        case .hours, .words: step = .payment
        }
        return true
    }
}

/// Taking it back, from the page of the search.
@MainActor
enum HoldTakenBack {
    /// What stands afterwards, or why it couldn't be taken back.
    static func run(dealId: String, api: APIClient = .shared) async -> Result<HoldPermission?, DealSaid> {
        guard NetworkMonitor.shared.isOnline else { return .failure(DealSaid(words: DealWords.offline)) }
        do {
            let answer: HoldPermissionResponse = try await api.request(DealEndpoints.takeBackHold(dealId: dealId))
            return .success(answer.permission)
        } catch {
            return .failure(DealSaid(words: DealWords.words(for: error)))
        }
    }
}

/// Why they couldn't prove that it is them. Nil where they closed it themselves.
enum HoldProofWords {
    static func isAbout(_ error: any Error) -> Bool {
        error is StepUpError || error is HoldProofError
    }

    static func said(_ error: any Error, nothingDone: String) -> String? {
        guard let stepUp = error as? StepUpError else {
            return "This takes a phone that knows you by your face or finger, or a password for your account."
        }
        return switch stepUp {
        case .cancelled: nil
        case .invalidPassword: "That password isn\u{2019}t right. \(nothingDone)"
        case .rateLimited: "Too many tries. Wait a little, then try again."
        case .network: DealWords.offline
        case .unavailable: "We couldn\u{2019}t check that it\u{2019}s you. \(nothingDone)"
        case let .server(words): words
        }
    }
}

struct DealSaid: Error {
    let words: String
}
