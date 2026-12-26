//
//  PaymentSheetPresenter.swift
//  Pantopus
//
//  Phase 3 (3A) — the shared Stripe PaymentSheet presenter that 3B/3C/3D
//  reuse. Every place money changes hands presents Stripe's own
//  PaymentSheet (card collection + SCA/3-D Secure + Apple Pay + error
//  states) — we NEVER build a card form. The server creates the
//  intent/setup-intent; the client only presents the sheet with the
//  returned client secret + customer + ephemeral key, then refreshes the
//  affected screen from the backend (the source of truth; webhooks
//  reconcile server-side).
//

import StripePaymentSheet
import UIKit

/// Outcome of a presented PaymentSheet, decoupled from Stripe's result
/// type so view-models stay testable without importing the SDK.
public enum PaymentSheetOutcome: Sendable, Equatable {
    case completed
    case canceled
    case failed(message: String)
}

/// Presents Stripe PaymentSheet. Abstracted behind a protocol so
/// view-models can be unit-tested with a stub.
@MainActor
public protocol PaymentSheetPresenting: Sendable {
    /// SetupIntent flow — saving a card with no immediate charge
    /// (Settings → Payments "Add payment method").
    func presentAddCard(
        setupIntentClientSecret: String,
        customer: String,
        ephemeralKey: String,
        publishableKey: String?
    ) async -> PaymentSheetOutcome

    /// PaymentIntent (or SetupIntent) flow — collecting payment for a gig /
    /// listing / tip. Reused by 3B/3C/3D.
    func presentPayment(
        clientSecret: String,
        customer: String,
        ephemeralKey: String,
        isSetupIntent: Bool,
        publishableKey: String?
    ) async -> PaymentSheetOutcome
}

@MainActor
public final class StripePaymentSheetPresenter: PaymentSheetPresenting {
    private let merchantDisplayName: String

    public init(merchantDisplayName: String = "Pantopus") {
        self.merchantDisplayName = merchantDisplayName
    }

    public func presentAddCard(
        setupIntentClientSecret: String,
        customer: String,
        ephemeralKey: String,
        publishableKey: String?
    ) async -> PaymentSheetOutcome {
        StripeBootstrap.configure(publishableKey: publishableKey ?? "")
        let configuration = makeConfiguration(customer: customer, ephemeralKey: ephemeralKey)
        let sheet = PaymentSheet(
            setupIntentClientSecret: setupIntentClientSecret,
            configuration: configuration
        )
        return await present(sheet)
    }

    public func presentPayment(
        clientSecret: String,
        customer: String,
        ephemeralKey: String,
        isSetupIntent: Bool,
        publishableKey: String?
    ) async -> PaymentSheetOutcome {
        StripeBootstrap.configure(publishableKey: publishableKey ?? "")
        let configuration = makeConfiguration(customer: customer, ephemeralKey: ephemeralKey)
        let sheet = isSetupIntent
            ? PaymentSheet(setupIntentClientSecret: clientSecret, configuration: configuration)
            : PaymentSheet(paymentIntentClientSecret: clientSecret, configuration: configuration)
        return await present(sheet)
    }

    /// Either sheet with its button in the asker's own words ("Save card"), where Stripe's "Pay" would say more than what
    /// happens: a card kept for one visit, a hold the bank wants approved.
    func presentSheet(
        _ intent: Intent,
        customer: String,
        ephemeralKey: String,
        publishableKey: String?,
        buttonLabel: String
    ) async -> PaymentSheetOutcome {
        StripeBootstrap.configure(publishableKey: publishableKey ?? "")
        var configuration = makeConfiguration(customer: customer, ephemeralKey: ephemeralKey)
        configuration.primaryButtonLabel = buttonLabel
        let sheet = switch intent {
        case let .setup(secret): PaymentSheet(setupIntentClientSecret: secret, configuration: configuration)
        case let .payment(secret): PaymentSheet(paymentIntentClientSecret: secret, configuration: configuration)
        }
        return await present(sheet)
    }

    /// What a sheet is for: a card to keep, or a payment, each by its client secret.
    enum Intent {
        case setup(String)
        case payment(String)
    }

    // MARK: - Configuration

    private func makeConfiguration(customer: String, ephemeralKey: String) -> PaymentSheet.Configuration {
        var configuration = PaymentSheet.Configuration()
        configuration.merchantDisplayName = merchantDisplayName
        configuration.returnURL = "pantopus://stripe-redirect"
        // The customer + ephemeral key let PaymentSheet show saved cards and
        // save new ones. They're best-effort for one-off checkouts (3B): when
        // the backend couldn't mint a key we still collect a card against the
        // client secret rather than failing the whole flow.
        if !customer.isEmpty, !ephemeralKey.isEmpty {
            configuration.customer = .init(id: customer, ephemeralKeySecret: ephemeralKey)
        }
        // Must match the app's Apple Pay entitlement and the processing
        // certificate registered with Stripe. Card entry remains available
        // when this device cannot use Apple Pay.
        configuration.applePay = .init(
            merchantId: "merchant.com.pantopus",
            merchantCountryCode: "US"
        )
        return configuration
    }

    // MARK: - Presentation

    private func present(_ sheet: PaymentSheet) async -> PaymentSheetOutcome {
        guard let presenter = AppWindow.topViewController else {
            return .failed(message: "Couldn't present the payment sheet. Please try again.")
        }
        return await withCheckedContinuation { continuation in
            // Capture `sheet` so it lives until the completion fires.
            sheet.present(from: presenter) { [sheet] result in
                _ = sheet
                switch result {
                case .completed:
                    continuation.resume(returning: .completed)
                case .canceled:
                    continuation.resume(returning: .canceled)
                case let .failed(error):
                    continuation.resume(returning: .failed(message: error.localizedDescription))
                }
            }
        }
    }
}
