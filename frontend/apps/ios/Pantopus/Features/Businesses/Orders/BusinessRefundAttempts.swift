//
//  BusinessRefundAttempts.swift
//  Pantopus
//
//  A refund whose answer never came (contract 14, section 8). Nobody knows whether it went through, so it is kept with its
//  own id, also after the sheet or the app closes, until the server has said: sent again, the same id is the same refund.
//  Before that nothing else can be refunded on that order from this phone, or a part could go back twice.
//

import Foundation

struct BusinessRefundAttempt: Codable, Equatable {
    /// The refund's own id, kept for its retries.
    var requestId = UUID().uuidString.lowercased()
    /// Nil gives all of it back.
    let cents: Int?
    let note: String?
    /// The request it answers; nil for the shop's own refund.
    var askId: String?
    /// "$3.00", as the button said it.
    let amount: String
    /// What had been refunded on the order as the page showed it: when more has been since, the server sends nothing. Nil
    /// where the order didn't say, and then nothing is claimed about it.
    let refundedBefore: Int?
    /// What the shop chose about the reward the customer used; nil where the sheet didn't ask.
    var givesRewardBack: Bool?

    /// "Refund anyway": the same amount, as the shop's own refund, and a new one.
    var anyway: BusinessRefundAttempt {
        BusinessRefundAttempt(
            cents: cents, note: note, askId: nil, amount: amount, refundedBefore: refundedBefore, givesRewardBack: givesRewardBack
        )
    }
}

/// What came of a refund.
enum BusinessRefundOutcome: Equatable {
    case done
    /// The server's no, or that it couldn't be sent: another try, or another amount, may go through.
    case refused(String)
    /// The server's no to any refund as it was asked for here: the same again would only be refused again.
    case over(String)
    /// The request it was to answer is gone. Asked before anything is refunded.
    case gone(StorefrontFailure.Confirm)
    /// Only the answer is missing: it may have gone through.
    case unsure
}

@MainActor
enum BusinessRefundAttempts {
    /// On their way now, from any window.
    private static var sending: Set<String> = []

    private static func key(_ orderId: String) -> String {
        "pantopus.refund.unanswered.\(orderId)"
    }

    static func waiting(_ orderId: String) -> BusinessRefundAttempt? {
        UserDefaults.standard.data(forKey: key(orderId)).flatMap { try? JSONDecoder().decode(BusinessRefundAttempt.self, from: $0) }
    }

    /// Kept before it goes, for the app may close before the answer comes. False when another one is on its way or still
    /// waits for its answer: that one is finished first.
    static func begin(_ attempt: BusinessRefundAttempt, orderId: String) -> Bool {
        let before = waiting(orderId)
        guard before == nil || before == attempt, sending.insert(orderId).inserted else { return false }
        UserDefaults.standard.set(try? JSONEncoder().encode(attempt), forKey: key(orderId))
        return true
    }

    static func end(_ orderId: String) {
        sending.remove(orderId)
    }

    static func forget(_ attempt: BusinessRefundAttempt, orderId: String) {
        guard waiting(orderId)?.requestId == attempt.requestId else { return }
        UserDefaults.standard.removeObject(forKey: key(orderId))
    }
}
