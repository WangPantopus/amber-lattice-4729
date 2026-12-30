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
    /// Saved by an earlier press: another press only sends it again.
    private var saved: String?
    private let sheet = StripePaymentSheetPresenter()

    /// The visit once the card did its work; nil when it didn't, with `problem` saying why (nothing when the person
    /// closed the card sheet).
    func run(
        visitId: String,
        send: @MainActor (_ setupIntentId: String) async throws -> CrewDayVisitAnswer
    ) async -> CrewDayVisitDTO? {
        guard !isWorking else { return nil }
        isWorking = true
        problem = nil
        defer { isWorking = false }
        do {
            guard let setup = try await card(CrewDayEndpoints.cardSetup(visit: visitId)) else { return nil }
            let answer = try await send(setup)
            saved = nil
            return try await finish(answer, visitId: visitId)
        } catch {
            problem = CrewDayErrors.message(error)
            // Another card is needed: the sheet is for a new one again.
            if ["CARD_DECLINED", "PAYMENT_METHOD_INVALID", "EXTRA_CARD_FAILED"].contains(CrewDayErrors.code(error) ?? "") { saved = nil }
            return nil
        }
    }

    /// The visit after a step on the card that is saved already: with the bank's own approval first, where it asks for one.
    func finish(_ answer: CrewDayVisitAnswer, visitId: String) async throws -> CrewDayVisitDTO {
        guard let approve = answer.approve, !approve.clientSecret.isEmpty else { return answer.booking }
        return try await approved(approve, visitId: visitId)
    }

    func forget() {
        saved = nil
    }

    /// Only saves a card and answers its setup: nothing is held with it. Nil when it wasn't saved.
    func save(_ setup: Endpoint) async -> String? {
        guard !isWorking else { return nil }
        isWorking = true
        problem = nil
        defer { isWorking = false }
        do {
            return try await card(setup)
        } catch {
            problem = CrewDayErrors.message(error)
            return nil
        }
    }

    private func card(_ endpoint: Endpoint) async throws -> String? {
        if let saved { return saved }
        let setup: CrewDayCardSetupDTO = try await APIClient.shared.request(endpoint)
        let outcome = await sheet.presentAddCard(
            setupIntentClientSecret: setup.clientSecret,
            // "For this visit only": a card kept for another visit, or the one just declined, is never offered here.
            customer: "",
            ephemeralKey: "",
            publishableKey: setup.publishableKey,
            buttonLabel: "Use this card"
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
        let outcome = await sheet.approve(
            clientSecret: approve.clientSecret,
            paymentMethodId: approve.paymentMethodId,
            publishableKey: approve.publishableKey
        )
        if case let .failed(message) = outcome { problem = message }
        let answer: CrewDayVisitAnswer = try await APIClient.shared.request(CrewDayEndpoints.cardCheck(visit: visitId))
        return answer.booking
    }
}
