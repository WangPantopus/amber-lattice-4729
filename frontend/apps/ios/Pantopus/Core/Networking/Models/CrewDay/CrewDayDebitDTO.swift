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

    private enum CodingKeys: String, CodingKey {
        case state, text, account
        case canChange = "can_change"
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
    /// A persisted choice can survive the closure of new bank setup. Older action lists still offer to charge the card.
    var waitsForBank: Bool {
        if state.key == "bank_pays" { return true }
        guard let bank else { return false }
        switch bank.state {
        case "failed", "can_choose": return false
        case "chosen": return status == "done"
        case "returned": return status != "payment_failed"
        default: return true
        }
    }

    var needsBankWords: Bool {
        status == "done" && problem?.status != "open" && waitsForBank && state.key != "bank_pays"
    }

    var bankWords: String? {
        guard let bank else { return nil }
        if bank.state == "settled", status != "paid" { return "Your bank payment is being checked." }
        return bank.text
    }
}
