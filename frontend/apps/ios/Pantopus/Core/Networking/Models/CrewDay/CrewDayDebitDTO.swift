//
//  CrewDayDebitDTO.swift
//  Pantopus
//

import Foundation

struct CrewDayDebitDTO: Decodable, Hashable {
    let state: String
    let text: String
    let account: String?
    let canChange: Bool?
    @KeptPart var shown: String?
    @KeptPart var totalCents: Int?

    private enum CodingKeys: String, CodingKey {
        case state, text, account, shown
        case totalCents = "total_cents"
        case canChange = "can_change"
    }
}

/// A withdrawal is permission to return to the card for this exact amount. No other fields go back.
struct CrewDayDebitWithdrawal: Encodable, Equatable {
    let shown: String
    let totalCents: Int

    init?(_ visit: CrewDayVisitDTO) {
        guard visit.isGuest == false, let bank = visit.bank, bank.state == "chosen", bank.canChange == true,
              !bank.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let proof = bank.shown, !proof.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let amount = bank.totalCents, amount > 0, let terms = visit.agreement, terms.totalCents == amount,
              !terms.cardText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        shown = proof
        totalCents = amount
    }

    private enum CodingKeys: String, CodingKey {
        case shown
        case totalCents = "total_cents"
    }
}

struct CrewDayDebitSetup: Decodable {
    let setupIntentId: String
    let clientSecret: String
    let publishableKey: String
    let totalCents: Int
    let text: String
    let shown: String

    private enum CodingKeys: String, CodingKey {
        case setupIntentId = "setup_intent_id"
        case clientSecret = "client_secret"
        case publishableKey = "publishable_key"
        case totalCents = "total_cents"
        case text, shown
    }

    /// Only the three values the server needs to bind this agreement. Never send the Stripe secret back.
    struct Permission: Encodable {
        let setupIntentId: String
        let shown: String
        let totalCents: Int

        private enum CodingKeys: String, CodingKey {
            case setupIntentId = "setup_intent_id"
            case shown
            case totalCents = "total_cents"
        }
    }

    var permission: Permission {
        Permission(setupIntentId: setupIntentId, shown: shown, totalCents: totalCents)
    }
}

extension CrewDayVisitDTO {
    /// A persisted choice can survive the closure of new bank setup. After the work the server offers "Looks good" beside an
    /// account that can pay, and leaves it out while the payment waits.
    var waitsForBank: Bool {
        if state.key == "bank_pays" { return true }
        guard let bank else { return false }
        switch bank.state {
        case "failed", "can_choose": return false
        case "chosen": return status == "done" && !offersLooksGood
        case "returned": return status != "payment_failed"
        default: return true
        }
    }

    var needsBankWords: Bool {
        status == "done" && problem?.status != "open" && waitsForBank && state.key != "bank_pays"
    }

    var bankWords: String? {
        guard isGuest == false, let bank else { return nil }
        if bank.state == "settled", status != "paid" { return "Your bank payment is being checked." }
        return bank.text
    }
}
