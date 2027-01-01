//
//  BuyPackageViewModel.swift
//  Pantopus
//
//  G10 Buy Package (customer) — Stream I15. Checkout for a session package:
//  `POST /packages/:id/buy` creates the credit and returns a Stripe
//  `clientSecret` when priced (>0) — we present the shared `PaymentSheet`
//  (card + SCA + declined) and never mark paid client-side. Behind
//  `SchedulingFeatureFlags.paidEnabled` + Stripe TEST mode. Matches
//  `buypackage-frames.jsx` (logged-in / declined / already-owns-credits upsell).
//
//  Data note: there is no public "get package by id" endpoint (GET /packages is
//  owner-gated), so the summary is best-effort via the owner-scoped list — it
//  resolves for an owner-context viewer; a true third-party buyer reaches this
//  screen from the public booking page (I5) carrying richer context.
//

import Foundation
import Observation
import SwiftUI

@Observable
@MainActor
final class BuyPackageViewModel {
    enum Phase: Equatable { case loading, ready, error(String), comingSoon }
    enum PayState: Equatable {
        case idle, paying, paid, declined(String)
        /// The business changed the price meanwhile: the new one is on screen and nothing was started.
        case priceChanged(String)
    }

    // MARK: Inputs

    let owner: SchedulingOwner
    let packageId: String
    /// The business's booking page: where a customer, who isn't on its team, reads the package.
    let pageSlug: String?
    let push: @MainActor (SchedulingRoute) -> Void
    private let client: SchedulingClient
    private let presenter: any PaymentSheetPresenting
    /// One purchase per visit: a retry (a lost reply, a second tap) reuses this
    /// id, so the server answers with the pack it already granted. Another price
    /// is another purchase.
    private var purchaseRequestId = UUID().uuidString

    // MARK: State

    private(set) var phase: Phase = .loading
    private(set) var payState: PayState = .idle
    private(set) var package: SchedulingPackageDTO?
    /// The one service it is for, by name, where the page says.
    private var serviceName: String?
    /// The server has seen the payment: the sessions can be used.
    private(set) var isConfirmed = true
    /// "Check again" is asking it.
    private(set) var isChecking = false
    /// What was bought, while the server hasn't seen its payment yet.
    private var unconfirmed: PackageCreditDTO?
    /// An existing live credit on this package — drives the "use a credit
    /// instead" upsell (buypackage frame 4).
    private(set) var existingCredit: PackageCreditDTO?
    /// What is left on every pack of it they bought.
    private(set) var creditsLeft = 0
    /// The server said it isn't sold any more, which a read that failed doesn't say.
    private var isGone = false
    /// Who sells it, where its page says.
    private(set) var sellerName: String?
    /// True when no signed-in user is resolved — drives the guest-email card
    /// (buypackage frame 2). View-only structure; the email field + "Sign in"
    /// link are not yet wired to an auth/receipt endpoint (deferred backend).
    private(set) var isGuest = false

    var theme: SchedulingIdentityTheme {
        owner.theme
    }

    var accent: Color {
        theme.accent
    }

    var accentBg: Color {
        theme.accentBg
    }

    var totalLabel: String {
        SchedulingMoney.format(cents: package?.priceCents, currency: package?.currency)
    }

    var perSessionLabel: String {
        SchedulingMoney.perSession(totalCents: package?.priceCents, sessions: package?.sessionsCount, currency: package?.currency)
    }

    var serviceLabel: String {
        serviceName ?? (package?.eventTypeId == nil ? "All of this provider's services" : "The selected service")
    }

    var payButtonLabel: String {
        if case .declined = payState { return "Try payment again" }
        return package?.priceCents.map { $0 > 0 } == true ? "Pay \(totalLabel)" : "Get package"
    }

    init(
        owner: SchedulingOwner,
        packageId: String,
        pageSlug: String?,
        push: @escaping @MainActor (SchedulingRoute) -> Void,
        client: SchedulingClient,
        presenter: any PaymentSheetPresenting
    ) {
        self.owner = owner
        self.packageId = packageId
        self.pageSlug = pageSlug
        self.push = push
        self.client = client
        self.presenter = presenter
    }

    // MARK: Lifecycle

    func load() async {
        guard SchedulingFeatureFlags.paidEnabled else { phase = .comingSoon
            return
        }
        phase = .loading
        // Signed-out viewers see the guest-email card (buypackage frame 2).
        if case .signedOut = AuthManager.shared.state { isGuest = true }
        await readPackage()
        // Nobody pays without seeing what it costs.
        guard package != nil else {
            phase = .error(isGone ? "This package isn't for sale right now." : "Couldn't open this package. Try again.")
            return
        }
        // Detect an existing credit on this package for the upsell.
        if let mine: MyPackagesResponse = try? await client.request(SchedulingEndpoints.getMyPackages()) {
            // Not one that ran out of time: it can't be used (`usable`, absent from an older server).
            let live = mine.credits.filter { $0.packageId == packageId && ($0.remainingSessions ?? 0) > 0 && $0.usable != false }
            existingCredit = live.first
            creditsLeft = live.reduce(0) { $0 + ($1.remainingSessions ?? 0) }
        }
        phase = .ready
    }

    /// What it is and costs: from the business's page for a customer, else the owner's own list.
    private func readPackage() async {
        guard let pageSlug else {
            if let mine: PackagesResponse = try? await client.request(SchedulingEndpoints.getPackages(owner: owner)) {
                package = mine.packages.first { $0.id == packageId }
                isGone = package == nil
            }
            return
        }
        let endpoint = SchedulingPublicEndpoints.package(slug: pageSlug, packageId: packageId)
        let answer: PublicPackageResponse
        do {
            answer = try await client.request(endpoint)
        } catch {
            if case .notFound? = error as? SchedulingError { isGone = true }
            return
        }
        if sellerName == nil {
            let page: PublicBookView? = try? await client.request(SchedulingPublicEndpoints.bookPage(slug: pageSlug))
            sellerName = page?.page.title
        }
        let sold = answer.package
        serviceName = sold.eventType?.name
        package = SchedulingPackageDTO(
            id: sold.id,
            ownerType: nil,
            ownerId: owner.businessIdValue,
            name: sold.name,
            sessionsCount: sold.sessionsCount,
            priceCents: sold.priceCents,
            currency: sold.currency,
            eventTypeId: sold.eventType?.id,
            isActive: true,
            createdAt: nil,
            soldCount: nil
        )
    }

    // MARK: Purchase

    func pay() async {
        guard payState != .paying else { return }
        payState = .paying
        do {
            let result: BuyPackageResponse = try await client.request(
                SchedulingEndpoints.buyPackage(
                    id: packageId,
                    clientRequestId: purchaseRequestId,
                    expectedPriceCents: package?.priceCents
                )
            )
            guard let secret = result.clientSecret, !secret.isEmpty else {
                // Free package — credit granted, no charge.
                payState = .paid
                return
            }
            let outcome = await presenter.presentPayment(
                clientSecret: secret,
                customer: "",
                ephemeralKey: "",
                isSetupIntent: false,
                publishableKey: nil
            )
            switch outcome {
            case .completed:
                isConfirmed = await confirm(result.credit, tries: 3)
                unconfirmed = isConfirmed ? nil : result.credit
                payState = .paid
            case .canceled:
                payState = .idle
            case let .failed(message):
                // The answer to a charge may have been lost on the way, so the server is asked before it can be tried again.
                let wentThrough = await confirm(result.credit)
                payState = wentThrough ? .paid : .declined(message)
            }
        } catch let error as SchedulingError where error.code == "PRICE_CHANGED" {
            purchaseRequestId = UUID().uuidString
            await readPackage()
            payState = .priceChanged(error.userMessage ?? "The price changed. Check it and try again.")
        } catch let error as SchedulingError {
            payState = .declined(error.userMessage ?? "That payment didn't go through. Try another card.")
        } catch {
            payState = .declined("That payment didn't go through. Try another card.")
        }
    }

    /// Has the server look at the payment, which is what lets a session be used. It can need a moment after the sheet has
    /// closed: asked again, up to `tries` times, only while it says the payment hasn't come through.
    private func confirm(_ credit: PackageCreditDTO, tries: Int = 1) async -> Bool {
        let endpoint = SchedulingEndpoints.confirmPackage(creditId: credit.id)
        for attempt in 1...max(1, tries) {
            do {
                let answer: ConfirmPackageResponse = try await client.request(endpoint)
                return answer.paid
            } catch {
                guard attempt < tries, (error as? SchedulingError)?.code == "PAYMENT_NOT_COMPLETE" else { return false }
                try? await Task.sleep(for: .seconds(2))
            }
        }
        return false
    }

    /// "Check again": the card was accepted and the server hadn't seen the payment. Nothing is paid twice.
    func checkAgain() async {
        guard let credit = unconfirmed, !isChecking else { return }
        isChecking = true
        defer { isChecking = false }
        guard await confirm(credit, tries: 2) else { return }
        unconfirmed = nil
        isConfirmed = true
    }

    /// Upsell action — go back to manage existing credits instead of buying more.
    func useCreditInstead() {
        push(.myPackages)
    }
}
