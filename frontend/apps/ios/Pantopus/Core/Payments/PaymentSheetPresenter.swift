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
    /// Where nothing is paid yet: "Hold $230 on my card".
    private let buttonLabel: String?

    public init(merchantDisplayName: String = "Pantopus", buttonLabel: String? = nil) {
        self.merchantDisplayName = merchantDisplayName
        self.buttonLabel = buttonLabel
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

    /// For one Crew Day visit. Only enable the wallet when this visit permits it. A bank-only setup intent
    /// supplies its own payment method and takes Stripe's mandate in addition to the household's permission.
    func presentAddCard(
        setupIntentClientSecret: String,
        publishableKey: String?,
        buttonLabel: String,
        useApplePay: Bool,
        bankAccount: Bool = false
    ) async -> PaymentSheetOutcome {
        StripeBootstrap.configure(publishableKey: publishableKey ?? "")
        var configuration = makeConfiguration(customer: "", ephemeralKey: "")
        if bankAccount || !useApplePay { configuration.applePay = nil }
        if bankAccount {
            configuration.allowsDelayedPaymentMethods = true
        } else {
            configuration.primaryButtonLabel = buttonLabel
        }
        let sheet = PaymentSheet(setupIntentClientSecret: setupIntentClientSecret, configuration: configuration)
        return await present(sheet) { StripeFault.words($0, while: bankAccount ? .savesAccount : .savesCard) }
    }

    /// The bank's own approval of a payment on a card that is already saved: its page alone, with no card to pick again.
    /// An empty message: how it ended isn't known here, and the server has to be asked.
    func approve(clientSecret: String, paymentMethodId: String, publishableKey: String?) async -> PaymentSheetOutcome {
        StripeBootstrap.configure(publishableKey: publishableKey ?? "")
        guard let presenter = AppWindow.topViewController else {
            return .failed(message: "Couldn't open your bank's approval. Please try again.")
        }
        let params = STPPaymentIntentParams(clientSecret: clientSecret)
        params.paymentMethodId = paymentMethodId
        params.returnURL = "pantopus://stripe-redirect"
        let context = BankApprovalContext(presenter: presenter)
        return await withCheckedContinuation { continuation in
            STPPaymentHandler.shared().confirmPayment(params, with: context) { [context] status, _, error in
                _ = context
                switch status {
                case .succeeded: continuation.resume(returning: .completed)
                case .canceled: continuation.resume(returning: .canceled)
                default:
                    continuation.resume(returning: .failed(message: StripeFault.words(error, while: .approves)))
                }
            }
        }
    }

    // MARK: - Configuration

    private func makeConfiguration(customer: String, ephemeralKey: String) -> PaymentSheet.Configuration {
        var configuration = PaymentSheet.Configuration()
        configuration.merchantDisplayName = merchantDisplayName
        configuration.returnURL = "pantopus://stripe-redirect"
        if let buttonLabel { configuration.primaryButtonLabel = buttonLabel }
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

    private func present(
        _ sheet: PaymentSheet,
        words: @escaping @MainActor (any Error) -> String = { $0.localizedDescription }
    ) async -> PaymentSheetOutcome {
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
                    continuation.resume(returning: .failed(message: words(error)))
                }
            }
        }
    }
}

/// Where the bank's page opens from.
private final class BankApprovalContext: NSObject, STPAuthenticationContext {
    private let presenter: UIViewController

    init(presenter: UIViewController) {
        self.presenter = presenter
    }

    func authenticationPresentingViewController() -> UIViewController {
        presenter
    }
}
