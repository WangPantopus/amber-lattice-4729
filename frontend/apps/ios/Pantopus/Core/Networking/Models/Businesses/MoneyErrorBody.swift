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
