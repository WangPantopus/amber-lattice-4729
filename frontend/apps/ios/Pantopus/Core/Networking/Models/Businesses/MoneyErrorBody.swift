//
//  MoneyErrorBody.swift
//  Pantopus
//
//  The Wave A money routes' error body (`backend/routes/businessMoney.js`,
//  `myBusinesses.js`): every `error` is a sentence safe to show, and `code`
//  says what happened (`QUOTE_CHANGED`, `REFUND_STATE_CHANGED`, …).
//

import Foundation

/// The money routes' error body: `{ error, code, field?, quote? }`.
public struct MoneyErrorBody: Decodable, Sendable, Hashable {
    public let error: String?
    public let code: String?
    public let field: String?

    /// Reads the body an `APIError` carries, when there is one.
    public static func from(_ error: any Error) -> MoneyErrorBody? {
        guard let raw = rawBody(of: error), let data = raw.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(MoneyErrorBody.self, from: data)
    }

    /// The raw JSON body of a 4xx or 5xx, if the error kept one.
    public static func rawBody(of error: any Error) -> String? {
        switch error as? APIError {
        case let .clientError(_, message): message
        case let .server(_, body): body
        default: nil
        }
    }

    /// The server's sentence, which the money routes always make safe to
    /// show; otherwise the client's usual copy for the error.
    public static func message(for error: any Error, fallback: String) -> String {
        if let text = from(error)?.error?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty,
           !APIError.isMachineCode(text) {
            return text
        }
        return (error as? APIError)?.errorDescription ?? fallback
    }
}

/// What the server answered when asked to confirm a payment the card sheet completed
/// (`POST /api/businesses/invoices/:id/confirm`).
public enum PaymentConfirmAnswer: Sendable, Equatable {
    /// Nothing was taken, and the server's sentence says why (a total for money
    /// between people would be passed, the request was cancelled meanwhile, the
    /// coupon was used on another purchase).
    case refused(message: String)
    /// Not known yet: still settling, or the answer never arrived. The server
    /// finishes it from Stripe's own word, so this is not a failed payment.
    case unknown
}

public extension MoneyErrorBody {
    /// The mail coupon a payment was made with was used on another purchase before it was taken.
    static let couponGone = "COUPON_NO_LONGER_AVAILABLE"

    /// Reads a failed confirm. Only an answer that says nothing was taken is a
    /// refusal; "not complete yet", a server fault and no answer at all are unknown.
    static func confirmAnswer(for error: any Error) -> PaymentConfirmAnswer {
        guard case .clientError = error as? APIError else { return .unknown }
        let code = from(error)?.code ?? ""
        let refusals: Set<String> = [
            "PAYER_DAY_LIMIT", "PAYER_MONTH_LIMIT", "PAYEE_LIMIT", "PAYMENT_REFUSED", "INVOICE_VOID", couponGone
        ]
        // A 429 with none of these codes only means "asked too often": it says nothing about the payment.
        guard refusals.contains(code) else { return .unknown }
        return .refused(message: message(for: error, fallback: "This payment didn't go through. Your card was not charged."))
    }
}
