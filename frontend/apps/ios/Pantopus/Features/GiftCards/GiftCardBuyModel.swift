//
//  GiftCardBuyModel.swift
//  Pantopus
//
//  Buying a business's gift card (Phase C1): an amount, who it is for, Stripe's PaymentSheet, and the server's word that
//  it was paid. The code goes out by email, never to the app.
//

import Foundation
import Observation

@Observable
@MainActor
final class GiftCardBuyModel {
    enum Outcome: Equatable {
        /// Paid, and the code is on its way to this address, or (nil) to the buyer's own.
        case sent(amount: String, to: String?)
        /// The card sheet finished and the server doesn't know yet: the code follows once it does.
        case checking(amount: String)
    }

    let businessId: String
    let businessName: String
    let offer: GiftCardOfferDTO
    private let wayIn: String?
    var cents: Int?
    /// An amount of their own, as typed.
    var typed = ""
    var isCustom = false
    var isForSomeoneElse = false
    var recipientName = ""
    var recipientEmail = ""
    var note = ""
    private(set) var isPaying = false
    private(set) var problem: String?
    private(set) var outcome: Outcome?

    private let api: APIClient
    private let checkout: CheckoutCoordinator
    /// The same choices keep their request id, so asking twice makes one card.
    private var attempt: (terms: [String], requestId: String)?

    init(_ target: GiftCardTarget, api: APIClient = .shared, checkout: CheckoutCoordinator = CheckoutCoordinator()) {
        businessId = target.businessId
        businessName = target.businessName
        offer = target.offer
        wayIn = target.wayIn
        self.api = api
        self.checkout = checkout
        cents = offer.presets.count > 1 ? offer.presets[1] : offer.presets.first
        isCustom = offer.presets.isEmpty
    }

    var amountCents: Int? {
        isCustom ? CatalogPrice.cents(typed) : cents
    }

    func pick(_ preset: Int) {
        isCustom = false
        cents = preset
        problem = nil
    }

    // MARK: - Paying

    func pay() async {
        guard !isPaying, let body = body(), let amount = amountCents else { return }
        isPaying = true
        problem = nil
        defer { isPaying = false }
        do {
            let answer: GiftCardPurchaseResponse = try await StorefrontAPI.send(
                GiftCardEndpoints.buy(businessId: businessId, body: body), api: api
            )
            let words = BusinessMoneyFormat.money(amount)
            guard let payment = answer.payment else {
                // Asked twice, and the first one was paid.
                await settle(answer.giftCard, amount: words, to: body.recipientEmail)
                return
            }
            let result = await checkout.present(PaymentIntentSheetParams(
                clientSecret: payment.clientSecret,
                customer: payment.customerId,
                ephemeralKey: payment.ephemeralKey,
                publishableKey: payment.publishableKey
            ))
            switch result {
            case .paid:
                await settle(answer.giftCard, amount: words, to: body.recipientEmail)
            case .canceled:
                break
            case let .declined(text), let .failed(text):
                // The sheet can also end badly when the answer was lost on the way: the server is asked first.
                if await isPaid(answer.giftCard.id) { outcome = .sent(amount: words, to: body.recipientEmail) } else { problem = text }
            }
        } catch let failure as StorefrontFailure {
            // The server refused this request (4xx): the next tap is a new one. No answer at all, or a 5xx fault,
            // keeps the id so asking again can't make a second card.
            if let status = failure.refusal?.status, status < 500 { attempt = nil }
            problem = failure.message(or: "Couldn't start the payment. Please try again.")
        } catch {}
    }

    private func settle(_ card: GiftCardDTO, amount: String, to email: String?) async {
        outcome = await isPaid(card.id) ? .sent(amount: amount, to: email) : .checking(amount: amount)
    }

    /// Only the server's word counts: it asks Stripe.
    private func isPaid(_ cardId: String) async -> Bool {
        for wait in [0, 1, 2, 3] {
            if wait > 0 { try? await Task.sleep(for: .seconds(wait)) }
            guard !Task.isCancelled else { return false }
            let answer: GiftCardResponse? = try? await StorefrontAPI.send(GiftCardEndpoints.confirm(giftCardId: cardId), api: api)
            if let answer, answer.giftCard.status == .active { return true }
        }
        return false
    }

    /// Nil when something isn't filled in right; `problem` says what.
    private func body() -> GiftCardPurchaseBody? {
        guard let amount = amountCents, (offer.minCents...offer.maxCents).contains(amount) else {
            let least = BusinessMoneyFormat.money(offer.minCents)
            return refuse("Choose an amount from \(least) to \(BusinessMoneyFormat.money(offer.maxCents)).")
        }
        var email: String?
        var name: String?
        var words: String?
        if isForSomeoneElse {
            let typed = recipientEmail.trimmingCharacters(in: .whitespacesAndNewlines)
            guard typed.range(of: #"^[^@\s]+@[^@\s]+\.[^@\s]+$"#, options: .regularExpression) != nil else {
                return refuse("Enter the email the gift card goes to.")
            }
            email = typed
            name = Self.kept(recipientName, 100)
            words = Self.kept(note, 300)
        }
        let terms = [String(amount), email ?? "", name ?? "", words ?? ""]
        if attempt?.terms != terms { attempt = (terms, UUID().uuidString.lowercased()) }
        return GiftCardPurchaseBody(
            amountCents: amount,
            clientRequestId: attempt?.requestId ?? UUID().uuidString.lowercased(),
            recipientEmail: email,
            recipientName: name,
            note: words,
            wayIn: wayIn
        )
    }

    private static func kept(_ text: String, _ most: Int) -> String? {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return words.isEmpty ? nil : String(words.prefix(most))
    }

    private func refuse(_ words: String) -> GiftCardPurchaseBody? {
        problem = words
        return nil
    }
}
