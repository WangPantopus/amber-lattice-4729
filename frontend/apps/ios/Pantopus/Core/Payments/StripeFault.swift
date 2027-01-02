//
//  StripeFault.swift
//  Pantopus
//
//  What a page says when Stripe answers with an error, for Crew Day's card, bank approval and bank account. A card's or a bank's own
//  no keeps its words. "Nothing was taken" stands only where Stripe refused the request itself. Everything else says nothing of
//  money: whoever opened the bank's page asks Pantopus's server next, and that asks Stripe.
//

import Foundation
import OSLog
import StripePaymentSheet

enum StripeFault {
    enum Step: String {
        case savesCard, savesAccount, approves
    }

    private static let log = Logger(subsystem: "com.pantopus.app", category: "stripe")

    /// Only as long as the server hasn't said how it ended.
    static let unclear = "We couldn't see how this ended. Close this visit and open it again before you try again."

    /// Empty: nothing to say before the server was asked.
    static func words(_ error: (any Error)?, while step: Step) -> String {
        let fault = error.map { $0 as NSError }
        let type = fault?.userInfo[STPError.stripeErrorTypeKey] as? String ?? ""
        let code = fault?.userInfo[STPError.stripeErrorCodeKey] as? String ?? ""
        note(step, type: type, code: code.isEmpty ? fault.map { "\($0.domain) \($0.code)" } ?? "" : code)
        if code.hasSuffix("_authentication_failure") || isKit(fault, .notAuthenticatedErrorCode) { return bankSaidNo(step) }
        if code.hasSuffix("_unexpected_state") { return unclear }
        switch type {
        case "card_error":
            return said(fault?.localizedDescription) ?? open(step)
        case "validation_error":
            return said(fault?.userInfo[STPError.errorMessageKey] as? String) ?? open(step)
        case "authentication_error", "rate_limit_error", "invalid_request_error":
            return step == .savesAccount ? "Your bank account couldn't be checked just now."
                : "Your card couldn't be checked just now. Nothing was taken. Please try again."
        default:
            // The kit's own error for a card that was refused after the bank's page: it has the card's words, and no type.
            return isKit(fault, .paymentErrorCode) ? said(fault?.localizedDescription) ?? open(step) : open(step)
        }
    }

    private static func bankSaidNo(_ step: Step) -> String {
        switch step {
        case .approves: "This wasn't approved with your bank. Try again or use another card."
        case .savesCard: "Your card couldn't be saved. Try again or use another card."
        case .savesAccount: notLinked
        }
    }

    private static func open(_ step: Step) -> String {
        switch step {
        case .approves: ""
        case .savesCard: "We couldn't save your card just now. Please try again."
        case .savesAccount: notLinked
        }
    }

    private static let notLinked = "Your bank account wasn't linked. Nothing changed, and your card still stands."

    /// Stripe's words for a customer. The kit puts one sentence of its own over everything that it has none for.
    private static func said(_ words: String?) -> String? {
        words.flatMap { $0.isEmpty || $0 == NSError.stp_unexpectedErrorMessage() ? nil : $0 }
    }

    private static func isKit(_ fault: NSError?, _ code: STPPaymentHandlerErrorCode) -> Bool {
        fault?.domain == STPPaymentHandler.errorDomain && fault?.code == code.rawValue
    }

    /// Type and code alone: never Stripe's message, a card or a key.
    private static func note(_ step: Step, type: String, code: String) {
        log.error("\(step.rawValue, privacy: .public): \(type, privacy: .public) \(code, privacy: .public)")
    }
}
