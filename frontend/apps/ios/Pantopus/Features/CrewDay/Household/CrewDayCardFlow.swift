//
//  CrewDayCardFlow.swift
//  Pantopus
//
//  A card for one visit: Stripe's own sheet saves it, then the server uses it (a reservation, or a card that failed put
//  right). When the bank wants the household itself to approve the hold or the payment, its approval follows, then what
//  Stripe says of it. The bank's page never opens by itself after Pantopus was in the background.
//

import Foundation
import Observation
import StripePaymentSheet
import UIKit

/// How often Pantopus has gone to the background since a tap first asked. A tap notes it as it goes out, and an answer that
/// waited through that opens no bank page.
@MainActor
enum CrewDayAway {
    private static var times = 0
    private static var watching: (any NSObjectProtocol)?

    static func count() -> Int {
        if watching == nil {
            watching = NotificationCenter.default.addObserver(
                forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
            ) { _ in
                MainActor.assumeIsolated { times += 1 }
            }
        }
        return times
    }
}

@Observable
@MainActor
final class CrewDayCardFlow {
    private(set) var isWorking = false
    var problem: String?
    /// The code of the last refusal, where the server gave one.
    private(set) var refusal: String?
    /// What went wrong last.
    private(set) var lastError: (any Error)?
    /// The bank said yes on its own page. A payment that still isn't through then is no refusal.
    private(set) var bankSaidYes = false
    /// Around the bank's own page: what has to be done before it opens, and how the visit is asked for after it. `visit` is the
    /// one it opens for.
    typealias Bank = @MainActor (_ visit: CrewDayVisitDTO, _ open: @MainActor () async -> Void) async throws -> CrewDayVisitAnswer
    /// Saved by an earlier press: another press only sends it again.
    private var saved: (visitId: String, setupId: String)?
    /// The server may already have seen a change. Its setup cannot be used again in this visit.
    private var usedSetups = Set<String>()
    /// Setups that went out without a number. The same card may go out again, and never gets a number afterwards.
    private var plainSetups = Set<String>()

    func sentChange(_ setupId: String, isPlain: Bool) {
        guard !isPlain else {
            plainSetups.insert(setupId)
            return
        }
        usedSetups.insert(setupId)
        (saved, walletNote) = (nil, nil)
    }

    /// The card that is ready went out before without a number, and its answer got lost or was a no.
    var wentOutPlain: Bool {
        saved.map { plainSetups.contains($0.setupId) } ?? false
    }

    /// Any card of this visit went out without a number: the next one reads the visit first, also from a sheet opened anew.
    var sentPlain: Bool {
        !plainSetups.isEmpty
    }

    /// Closing a sheet invalidates every response still in flight for that opening, even if the same sheet reopens.
    private(set) var opening = 0
    /// Dismissing the sheet cannot restore a refused wallet or authorize a replacement from cached terms.
    private(set) var needsTypedReview = false

    func requireTypedReview() {
        needsTypedReview = true
        cardOnly = true
        saved = nil
        walletNote = nil
    }

    private var cardOnly = false
    private(set) var walletNote: String?
    private let session = AuthManager.shared.requestSessionGeneration

    private var stillHere: Bool {
        guard case .signedIn = AuthManager.shared.state else { return false }
        return session == AuthManager.shared.requestSessionGeneration && !Task.isCancelled
    }

    private let sheet = StripePaymentSheetPresenter()

    /// A new card was typed and is saved. What it may be used for is another yes.
    var isChosen: Bool {
        saved != nil
    }

    /// Only the card, in Stripe's own sheet. Nothing is held or charged.
    func choose(visitId: String, isWanted: @MainActor () -> Bool) async {
        guard !isWorking else { return }
        isWorking = true
        let (before, started) = (saved, opening)
        (problem, refusal, saved) = (nil, nil, nil)
        // Closed without another one: the card chosen before stays.
        defer {
            isWorking = false
            if !needsTypedReview, started == opening, stillHere, isWanted(), before?.visitId == visitId { saved = saved ?? before }
        }
        do { _ = try await card(for: visitId, button: "Save this card", isWanted: isWanted) } catch {
            guard started == opening, stillHere, isWanted() else { return }
            problem = CrewDayErrors.message(error)
        }
    }

    /// The visit once the card did its work; nil when it didn't, with `problem` saying why (nothing when the person
    /// closed the card sheet).
    func run(
        visitId: String,
        isWanted: @MainActor () -> Bool,
        bank: Bank? = nil,
        changingCard: Bool = false,
        send: @MainActor (_ setupIntentId: String) async throws -> CrewDayVisitAnswer
    ) async -> CrewDayVisitDTO? {
        guard !isWorking else { return nil }
        isWorking = true
        (problem, refusal, lastError, bankSaidYes) = (nil, nil, nil, false)
        let started = opening
        defer { isWorking = false }
        do {
            guard let setup = try await card(for: visitId, isWanted: isWanted), started == opening, stillHere, isWanted(),
                  saved?.visitId == visitId, saved?.setupId == setup else { return nil }
            let away = CrewDayAway.count()
            let answer = try await send(setup)
            saved = nil
            guard started == opening, stillHere, isWanted(), answer.booking.id == visitId else {
                throw CrewDayOpenEnd(text: nil)
            }
            return try await finish(answer, visitId: visitId, bank: bank, since: away)
        } catch {
            let words = CrewDayErrors.message(error)
            problem = words.isEmpty ? nil : words
            (refusal, lastError) = (CrewDayErrors.code(error), error)
            if refusal == "CARD_STATUS_ONLY" {
                // Status can be read, but this setup can never be sent again.
                (saved, walletNote, bankSaidYes) = (nil, nil, false)
                return nil
            }
            // Another card is needed: the sheet is for a new one again.
            if refusal == "WALLET_NOT_HERE" {
                (saved, walletNote) = (nil, nil)
                if !changingCard { cardOnly = true }
            }
            // Open too long: the next press opens a fresh form, Apple Pay included.
            if refusal == "WALLET_FORM_OLD" { (saved, walletNote) = (nil, nil) }
            if ["CARD_DECLINED", "PAYMENT_METHOD_INVALID", "EXTRA_CARD_FAILED"].contains(refusal ?? "") { saved = nil }
            return nil
        }
    }

    /// The visit after a step on the card that is saved already: with the bank's own approval first, where it asks for one.
    /// `since`: how often Pantopus had gone to the background when the step went out.
    func finish(_ answer: CrewDayVisitAnswer, visitId: String, bank: Bank? = nil, since away: Int) async throws -> CrewDayVisitDTO {
        bankSaidYes = false
        guard stillHere, answer.booking.id == visitId else { throw CrewDayOpenEnd(text: nil) }
        guard let approve = answer.approve, !approve.clientSecret.isEmpty else { return answer.booking }
        // This approval is then never used. The page reads the visit anew, and a press asks the server again: for whoever is
        // signed in, on the terms as they are by then.
        guard CrewDayAway.count() == away else {
            problem = "Your bank wants you to approve this. We didn't open it while you were away. Try again when you're ready."
            return answer.booking
        }
        return try await approved(approve, of: answer.booking, visitId: visitId, bank: bank)
    }

    func forget() {
        opening += 1
        (saved, refusal, lastError, walletNote) = (nil, nil, nil, nil)
    }

    /// Only saves a card for what `id` names and answers its setup: nothing is held with it. Nil when it wasn't saved.
    func save(for id: String, _ setup: Endpoint, isWanted: @MainActor () -> Bool) async -> String? {
        guard !isWorking else { return nil }
        isWorking = true
        problem = nil
        defer { isWorking = false }
        do {
            return try await card(for: id, opens: setup, isWanted: isWanted)
        } catch {
            problem = CrewDayErrors.message(error)
            return nil
        }
    }

    private func card(
        for visitId: String,
        opens form: Endpoint? = nil,
        button: String = "Use this card",
        isWanted: @MainActor () -> Bool
    ) async throws -> String? {
        guard stillHere, isWanted() else { return nil }
        if let saved, saved.visitId == visitId { return saved.setupId }
        let started = opening
        // Said as "now" only: with wallets on, this form obtains no mandate for a later Apple Pay charge.
        let applePay = !cardOnly && StripeAPI.deviceSupportsApplePay()
        let away = CrewDayAway.count()
        let setup: CrewDayCardSetupDTO = try await APIClient.shared.request(
            form ?? CrewDayEndpoints.cardSetup(visit: visitId, applePayNow: applePay),
            expectedSessionGeneration: session
        )
        guard started == opening, stillHere, isWanted(), CrewDayAway.count() == away else { return nil }
        guard !setup.setupIntentId.isEmpty, setup.setupIntentId == setup.setupIntentId.trimmingCharacters(in: .whitespacesAndNewlines),
              !setup.clientSecret.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !usedSetups.contains(setup.setupIntentId) else { throw CrewDayNotStarted.overtaken }
        walletNote = cardOnly ? nil : setup.payWith?.text
        let outcome = await sheet.presentAddCard(
            setupIntentClientSecret: setup.clientSecret,
            publishableKey: setup.publishableKey,
            buttonLabel: button,
            useApplePay: applePay && setup.allowsApplePay && StripeAPI.deviceSupportsApplePay()
        )
        // Being away while the form was open doesn't count: the bank's own app may be where the card was approved.
        guard started == opening, stillHere, isWanted() else { return nil }
        switch outcome {
        case .completed:
            saved = (visitId, setup.setupIntentId)
            return setup.setupIntentId
        case .canceled:
            return nil
        case let .failed(message):
            problem = message
            return nil
        }
    }

    /// The bank's own step, then the visit as Stripe leaves it: approved, or with a card that needs attention.
    private func approved(
        _ approve: CrewDayApproveDTO,
        of visit: CrewDayVisitDTO,
        visitId: String,
        bank: Bank?
    ) async throws -> CrewDayVisitDTO {
        let started = opening
        let open: @MainActor () async -> Void = {
            guard self.stillHere, self.opening == started else { return }
            let outcome = await self.sheet.approve(
                clientSecret: approve.clientSecret,
                paymentMethodId: approve.paymentMethodId,
                publishableKey: approve.publishableKey
            )
            guard self.stillHere, self.opening == started else { return }
            if case let .failed(message) = outcome { self.problem = message.isEmpty ? nil : message }
            if case .completed = outcome { self.bankSaidYes = true }
        }
        let answer: CrewDayVisitAnswer
        if let bank {
            answer = try await bank(visit, open)
        } else {
            await open()
            guard stillHere, started == opening else { throw CrewDayOpenEnd(text: nil) }
            answer = try await APIClient.shared.request(CrewDayEndpoints.cardCheck(visit: visitId), expectedSessionGeneration: session)
        }
        guard stillHere, started == opening, answer.booking.id == visitId else { throw CrewDayOpenEnd(text: nil) }
        // The server asked Stripe meanwhile. Where nothing is asked of the home any more, the visit says how it ended.
        if problem == StripeFault.unclear, !CrewDayUnsure.asks(answer.booking) { problem = nil }
        return answer.booking
    }
}
