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
    private var saved: String?
    private let sheet = StripePaymentSheetPresenter()

    /// A new card was typed and is saved. What it may be used for is another yes.
    var isChosen: Bool {
        saved != nil
    }

    /// Only the card, in Stripe's own sheet. Nothing is held or charged.
    func choose(visitId: String, isWanted: @MainActor () -> Bool = { true }) async {
        guard !isWorking else { return }
        isWorking = true
        let before = saved
        (problem, refusal, saved) = (nil, nil, nil)
        // Closed without another one: the card chosen before stays.
        defer { (isWorking, saved) = (false, saved ?? before) }
        do { _ = try await card(CrewDayEndpoints.cardSetup(visit: visitId), button: "Save this card", isWanted: isWanted) } catch {
            problem = CrewDayErrors.message(error)
        }
    }

    /// The visit once the card did its work; nil when it didn't, with `problem` saying why (nothing when the person
    /// closed the card sheet).
    func run(
        visitId: String,
        isWanted: @MainActor () -> Bool = { true },
        bank: Bank? = nil,
        send: @MainActor (_ setupIntentId: String) async throws -> CrewDayVisitAnswer
    ) async -> CrewDayVisitDTO? {
        guard !isWorking else { return nil }
        isWorking = true
        (problem, refusal, lastError, bankSaidYes) = (nil, nil, nil, false)
        defer { isWorking = false }
        do {
            guard let setup = try await card(CrewDayEndpoints.cardSetup(visit: visitId), isWanted: isWanted) else { return nil }
            let away = CrewDayAway.count()
            let answer = try await send(setup)
            saved = nil
            return try await finish(answer, visitId: visitId, bank: bank, since: away)
        } catch {
            let words = CrewDayErrors.message(error)
            problem = words.isEmpty ? nil : words
            (refusal, lastError) = (CrewDayErrors.code(error), error)
            // Another card is needed: the sheet is for a new one again.
            if ["CARD_DECLINED", "PAYMENT_METHOD_INVALID", "EXTRA_CARD_FAILED"].contains(refusal ?? "") { saved = nil }
            return nil
        }
    }

    /// The visit after a step on the card that is saved already: with the bank's own approval first, where it asks for one.
    /// `since`: how often Pantopus had gone to the background when the step went out.
    func finish(_ answer: CrewDayVisitAnswer, visitId: String, bank: Bank? = nil, since away: Int) async throws -> CrewDayVisitDTO {
        bankSaidYes = false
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
        (saved, refusal, lastError) = (nil, nil, nil)
    }

    /// Only saves a card and answers its setup: nothing is held with it. Nil when it wasn't saved.
    func save(_ setup: Endpoint, isWanted: @MainActor () -> Bool) async -> String? {
        guard !isWorking else { return nil }
        isWorking = true
        problem = nil
        defer { isWorking = false }
        do {
            return try await card(setup, isWanted: isWanted)
        } catch {
            problem = CrewDayErrors.message(error)
            return nil
        }
    }

    private func card(
        _ endpoint: Endpoint,
        button: String = "Use this card",
        isWanted: @MainActor () -> Bool
    ) async throws -> String? {
        if let saved { return saved }
        let setup: CrewDayCardSetupDTO = try await APIClient.shared.request(endpoint)
        // Closed meanwhile: a form over another page would save a card for nothing.
        guard isWanted() else { return nil }
        let outcome = await sheet.presentAddCard(
            setupIntentClientSecret: setup.clientSecret,
            // "For this visit only": a card kept for another visit, or the one just declined, is never offered here.
            customer: "",
            ephemeralKey: "",
            publishableKey: setup.publishableKey,
            buttonLabel: button
        )
        switch outcome {
        case .completed:
            saved = setup.setupIntentId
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
        let open: @MainActor () async -> Void = {
            let outcome = await self.sheet.approve(
                clientSecret: approve.clientSecret,
                paymentMethodId: approve.paymentMethodId,
                publishableKey: approve.publishableKey
            )
            if case let .failed(message) = outcome { self.problem = message }
            if case .completed = outcome { self.bankSaidYes = true }
        }
        if let bank { return try await bank(visit, open).booking }
        await open()
        let answer: CrewDayVisitAnswer = try await APIClient.shared.request(CrewDayEndpoints.cardCheck(visit: visitId))
        return answer.booking
    }
}
