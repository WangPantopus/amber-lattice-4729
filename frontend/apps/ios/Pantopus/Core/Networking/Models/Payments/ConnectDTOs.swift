//
//  ConnectDTOs.swift
//  Pantopus
//
//  Decodable models for the Stripe Connect (Express) payout surface
//  (`backend/routes/pays.js` `/connect/*`). Block 3C reads onboarding /
//  payouts-enabled state to gate withdraw, and opens Stripe-hosted Account
//  Link + Express dashboard URLs. Bank/identity/KYC fields are intentionally
//  not modelled — Stripe hosts that UI.
//

import Foundation

/// Body for `POST /api/payments/connect/account`. Both fields default
/// server-side (US / individual); the client sends an empty object.
public struct ConnectCreateAccountRequest: Encodable, Sendable, Hashable {
    public let country: String?
    public let businessType: String?

    public init(country: String? = nil, businessType: String? = nil) {
        self.country = country
        self.businessType = businessType
    }
}

/// Body of every request for Stripe's setup page: opened from an app, Stripe leads back to a page that says to go back to it, since
/// the browser in the app isn't signed in.
public struct ConnectOnboardingRequest: Encodable, Sendable, Hashable {
    public let platform: String

    public init(platform: String = "ios") {
        self.platform = platform
    }
}

/// The slim Connect-account projection the client needs to gate payouts.
/// Server keys are snake_case (`StripeAccount` row); only the gating fields
/// are decoded.
public struct ConnectAccountDTO: Decodable, Sendable, Hashable {
    public let stripeAccountId: String?
    public let chargesEnabled: Bool
    public let payoutsEnabled: Bool
    public let detailsSubmitted: Bool
    /// `StripeAccount.created_at` — when the seller first connected. The
    /// handler returns the whole row (`stripe/stripeService.js:449`), so this
    /// is real data; it dates the "Connected …" row on A14.6 Payments.
    public let createdAt: String?

    private enum CodingKeys: String, CodingKey {
        case stripeAccountId = "stripe_account_id"
        case chargesEnabled = "charges_enabled"
        case payoutsEnabled = "payouts_enabled"
        case detailsSubmitted = "details_submitted"
        case createdAt = "created_at"
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        stripeAccountId = try container.decodeIfPresent(String.self, forKey: .stripeAccountId)
        chargesEnabled = (try? container.decodeIfPresent(Bool.self, forKey: .chargesEnabled)) ?? false
        payoutsEnabled = (try? container.decodeIfPresent(Bool.self, forKey: .payoutsEnabled)) ?? false
        detailsSubmitted = (try? container.decodeIfPresent(Bool.self, forKey: .detailsSubmitted)) ?? false
        createdAt = try? container.decodeIfPresent(String.self, forKey: .createdAt)
    }

    public init(
        stripeAccountId: String? = nil,
        chargesEnabled: Bool = false,
        payoutsEnabled: Bool = false,
        detailsSubmitted: Bool = false,
        createdAt: String? = nil
    ) {
        self.stripeAccountId = stripeAccountId
        self.chargesEnabled = chargesEnabled
        self.payoutsEnabled = payoutsEnabled
        self.detailsSubmitted = detailsSubmitted
        self.createdAt = createdAt
    }
}

/// Where somebody's bank account stands, in the server's words (`backend/services/payoutSetup.js`): on the task they were picked for,
/// and in the wallet while money waits there. Nobody else gets it, and nobody who can be paid out.
public struct PayoutSetupDTO: Decodable, Sendable, Hashable {
    /// start, unfinished, more_needed, checking or refused.
    public let state: String
    public let title: String
    public let line: String
    public let button: String?
    /// setup opens Stripe's page, support writes to us.
    public let action: String?
}

/// `POST /api/payments/payout-setup`: Stripe's page.
struct PayoutSetupLinkResponse: Decodable {
    let url: String
}

/// `GET /api/payments/payout-setup`: how things stand now, asked of Stripe itself.
struct PayoutSetupStatusResponse: Decodable {
    let ready: Bool
    let payoutSetup: PayoutSetupDTO?

    enum CodingKeys: String, CodingKey {
        case ready
        case payoutSetup = "payout_setup"
    }
}

struct PayoutSetupBody: Encodable {
    let gigId: String?
    /// Where Stripe leads back to: `ConnectOnboardingRequest`.
    var platform = "ios"

    enum CodingKeys: String, CodingKey {
        case gigId = "gig_id"
        case platform
    }
}

/// `POST /api/payments/connect/account` — route `backend/routes/pays.js:161`.
public struct ConnectCreateAccountResponse: Decodable, Sendable, Hashable {
    public let stripeAccountId: String?
    public let account: ConnectAccountDTO?

    private enum CodingKeys: String, CodingKey {
        case stripeAccountId
        case account
    }
}

/// `GET /api/payments/connect/account` — route `backend/routes/pays.js:243`.
public struct ConnectAccountStatusResponse: Decodable, Sendable, Hashable {
    public let account: ConnectAccountDTO
    /// How an unfinished one stands, in the server's words. Nil once this person can be paid, and from an older server.
    public var payoutSetup: PayoutSetupDTO?

    private enum CodingKeys: String, CodingKey {
        case account
        case payoutSetup = "payout_setup"
    }
}

/// `POST /api/payments/connect/onboarding` — route `backend/routes/pays.js:213`.
public struct ConnectOnboardingResponse: Decodable, Sendable, Hashable {
    public let onboardingUrl: String
    public let expiresAt: Int?
}

/// `POST /api/payments/connect/dashboard` — route `backend/routes/pays.js:265`.
public struct ConnectDashboardResponse: Decodable, Sendable, Hashable {
    public let dashboardUrl: String
}
