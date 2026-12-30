//
//  CrewDayCardFlow.swift
//  Pantopus
//
//  A card for one visit: Stripe's own sheet saves it, then the server uses it (a reservation, or a card that failed put
//  right). When the bank wants the household itself to approve the hold or the payment, its approval follows, then what
//  Stripe says of it.
//

import Foundation
import Observation

@Observable
@MainActor
final class CrewDayCardFlow {
    private(set) var isWorking = false
    var problem: String?
    /// The code of the last refusal, where the server gave one.
    private(set) var refusal: String?
    /// The card was sent and no clear answer came: it may still have been charged.
    private(set) var isUnsure = false
    private(set) var lastError: (any Error)?
    /// The last one went on to the bank's own page.
    private(set) var askedBank = false
    /// And it said yes there. A payment that still isn't through then is no refusal.
    private(set) var bankSaidYes = false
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
        do { _ = try await card(for: visitId, button: "Save this card", isWanted: isWanted) } catch {
            problem = CrewDayErrors.message(error)
        }
    }

    /// The visit once the card did its work; nil when it didn't, with `problem` saying why (nothing when the person
    /// closed the card sheet).
    func run(
        visitId: String,
        isWanted: @MainActor () -> Bool = { true },
        send: @MainActor (_ setupIntentId: String) async throws -> CrewDayVisitAnswer
    ) async -> CrewDayVisitDTO? {
        guard !isWorking else { return nil }
        isWorking = true
        (problem, refusal, isUnsure, lastError, askedBank) = (nil, nil, false, nil, false)
        defer { isWorking = false }
        var wasSent = false
        do {
            guard let setup = try await card(for: visitId, isWanted: isWanted) else { return nil }
            wasSent = true
            let answer = try await send(setup)
            saved = nil
            return try await finish(answer, visitId: visitId)
        } catch {
            problem = CrewDayErrors.message(error)
            (refusal, lastError) = (CrewDayErrors.code(error), error)
            isUnsure = wasSent && CrewDayErrors.leavesOpen(error)
            // Another card is needed: the sheet is for a new one again.
            if ["CARD_DECLINED", "PAYMENT_METHOD_INVALID", "EXTRA_CARD_FAILED"].contains(refusal ?? "") { saved = nil }
            return nil
        }
    }

    /// The visit after a step on the card that is saved already: with the bank's own approval first, where it asks for one.
    func finish(_ answer: CrewDayVisitAnswer, visitId: String) async throws -> CrewDayVisitDTO {
        (askedBank, bankSaidYes) = (false, false)
        guard let approve = answer.approve, !approve.clientSecret.isEmpty else { return answer.booking }
        return try await approved(approve, visitId: visitId)
    }

    func forget() {
        (saved, refusal, isUnsure) = (nil, nil, false)
    }

    private func card(
        for visitId: String,
        button: String = "Use this card",
        isWanted: @MainActor () -> Bool
    ) async throws -> String? {
        if let saved { return saved }
        let setup: CrewDayCardSetupDTO = try await APIClient.shared.request(CrewDayEndpoints.cardSetup(visit: visitId))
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
    private func approved(_ approve: CrewDayApproveDTO, visitId: String) async throws -> CrewDayVisitDTO {
        askedBank = true
        let outcome = await sheet.approve(
            clientSecret: approve.clientSecret,
            paymentMethodId: approve.paymentMethodId,
            publishableKey: approve.publishableKey
        )
        if case let .failed(message) = outcome { problem = message }
        if case .completed = outcome { bankSaidYes = true }
        let answer: CrewDayVisitAnswer = try await APIClient.shared.request(CrewDayEndpoints.cardCheck(visit: visitId))
        return answer.booking
    }
}
