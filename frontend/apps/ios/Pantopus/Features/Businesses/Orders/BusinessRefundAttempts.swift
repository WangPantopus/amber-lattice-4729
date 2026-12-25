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
}

/// What came of a refund.
enum BusinessRefundOutcome: Equatable {
    case done
    /// The server's no, or that it couldn't be sent.
    case refused(String)
    /// The request it was to answer is gone. Asked before anything is refunded.
    case gone(StorefrontFailure.Confirm)
    /// Only the answer is missing: it may have gone through.
    case unsure
}

@MainActor
enum BusinessRefundAttempts {
    private static func key(_ orderId: String) -> String {
        "pantopus.refund.unanswered.\(orderId)"
    }

    static func waiting(_ orderId: String) -> BusinessRefundAttempt? {
        UserDefaults.standard.data(forKey: key(orderId)).flatMap { try? JSONDecoder().decode(BusinessRefundAttempt.self, from: $0) }
    }

    static func keep(_ attempt: BusinessRefundAttempt, orderId: String) {
        UserDefaults.standard.set(try? JSONEncoder().encode(attempt), forKey: key(orderId))
    }

    static func forget(_ orderId: String) {
        UserDefaults.standard.removeObject(forKey: key(orderId))
    }
}
