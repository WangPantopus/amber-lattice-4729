//
//  CounterPayAttempts.swift
//  Pantopus
//
//  A payment started at a business's counter, kept on the device until the app has shown how it ended. It is written
//  before the server is asked for a payment sheet, so if the app is closed while the card is being charged, opening
//  the same counter again first asks the server about that payment: a paid one shows its receipt, and one that never
//  went through goes on under the same request id, which the server answers with the same payment, never a second.
//
//  What is kept: an id of the app's own, the invoice's id, the amounts and the payer's own note. It outlives signing out,
//  under the account's id, so the same person signing in again still can't be charged twice.
//

import Foundation

struct CounterPayAttempt: Codable, Equatable {
    /// What the payer agreed to. Any change is a new checkout with a new request id.
    struct Terms: Codable, Equatable {
        let cents: Int
        let tipCents: Int
        let totalCents: Int
        let memo: String
        /// The coupon the payment carries.
        let redemptionId: String?
    }

    /// `client_request_id`: the server makes one payment for it, however often it is sent.
    let requestId: String
    let terms: Terms
    /// The payment's invoice, once the server has made it.
    var invoiceId: String?
    let startedAt: Date
}

/// One waiting attempt for each account and business.
@MainActor
struct CounterPayAttempts {
    private let defaults: UserDefaults
    private let account: String?

    /// How long an attempt is asked about. The server has long since settled an older one, which is in the payer's
    /// receipts.
    private static let keptFor: TimeInterval = 24 * 60 * 60

    init(account: String? = CounterPayAttempts.signedInAccount, defaults: UserDefaults = .standard) {
        self.account = account
        self.defaults = defaults
    }

    func load(businessId: String) -> CounterPayAttempt? {
        guard let key = key(businessId), let data = defaults.data(forKey: key) else { return nil }
        guard let attempt = try? JSONDecoder().decode(CounterPayAttempt.self, from: data),
              Date().timeIntervalSince(attempt.startedAt) < Self.keptFor else {
            defaults.removeObject(forKey: key)
            return nil
        }
        return attempt
    }

    func save(_ attempt: CounterPayAttempt, businessId: String) {
        guard let key = key(businessId), let data = try? JSONEncoder().encode(attempt) else { return }
        defaults.set(data, forKey: key)
    }

    func clear(businessId: String) {
        guard let key = key(businessId) else { return }
        defaults.removeObject(forKey: key)
    }

    private func key(_ businessId: String) -> String? {
        account.map { "pantopus.counterPay.attempt.\($0).\(businessId)" }
    }

    static var signedInAccount: String? {
        if case let .signedIn(user) = AuthManager.shared.state { return user.id }
        return nil
    }
}
