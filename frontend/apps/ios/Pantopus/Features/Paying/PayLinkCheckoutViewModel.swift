//
//  PayLinkCheckoutViewModel.swift
//  Pantopus
//
//  A business's payment link (`pantopus.com/pay/<token>`), paid in the app: what is asked, the server's tip choices
//  (none picked until the payer picks one), Stripe's PaymentSheet, and the green paid screen. The link is good for one
//  payment and the server lets one payer at it at a time, so it can't be paid twice; one the app was closed on is asked
//  about first when the link is opened again, and its receipt shown.
//

import CryptoKit
import Foundation
import Observation

@Observable
@MainActor
final class PayLinkCheckoutViewModel {
    enum Phase: Equatable {
        case loading
        case failed(message: String)
        /// The last try may have gone through: the server hasn't said yet.
        case unsettled(message: String)
        case ready(PayLinkPreviewDTO)
        case paid(PaidScreenDTO)
        /// The card was accepted and the server hasn't heard yet.
        case confirming
    }

    private(set) var phase: Phase = .loading
    /// The price for what is picked: the link's own, or the one for the coupon.
    private(set) var quote: InvoicePayQuoteDTO?
    private(set) var tip: InvoiceTipSelection?
    private(set) var showsCustomTip = false
    var customTipText = "" {
        didSet { if oldValue != customTipText { customTipEdited() } }
    }

    private(set) var isPricingTip = false
    private(set) var isPaying = false
    private(set) var message: String?
    /// What "Don't send me payment requests" answered.
    private(set) var stoppedText: String?

    private let token: String
    private let api: APIClient
    private let checkout: CheckoutCoordinator
    private let pending: PendingPayLinks
    private var coupon: DeepLinkRouter.LinkCoupon?
    private var customQuote: InvoicePayQuoteDTO?
    private var stopsEmails: Bool

    init(
        token: String,
        coupon: DeepLinkRouter.LinkCoupon? = nil,
        stopsEmails: Bool = false,
        api: APIClient = .shared,
        checkout: CheckoutCoordinator = CheckoutCoordinator(),
        pending: PendingPayLinks = PendingPayLinks()
    ) {
        self.token = token
        self.coupon = coupon
        self.stopsEmails = stopsEmails
        self.api = api
        self.checkout = checkout
        self.pending = pending
    }

    // MARK: - Opening the link

    func load() async {
        guard phase == .loading else { return }
        if stopsEmails {
            stopsEmails = false
            let answer = try? await api.request(PayLinksEndpoints.stopEmails(token: token), as: PayLinkStoppedResponse.self)
            stoppedText = answer?.text
        }
        if pending.contains(token) {
            guard await settle() else { return }
        }
        await read()
    }

    /// What became of a payment whose end the app didn't see. True when nothing was taken, so the link can be paid.
    private func settle() async -> Bool {
        switch await confirm() {
        case let .paid(screen):
            phase = .paid(screen)
            moneyMoved()
            return false
        case .notTaken:
            pending.remove(token)
            return true
        case .unknown:
            phase = .unsettled(message: "Your payment is still being checked. Wait for the answer before you pay again, "
                + "so you aren't charged twice.")
            return false
        }
    }

    /// "Try again", for a page that couldn't be read, a link someone else was paying or an answer still missing.
    func retry() async {
        phase = .loading
        message = nil
        await load()
    }

    private func read() async {
        do {
            let preview: PayLinkPreviewDTO = try await api.request(PayLinksEndpoints.preview(token: token))
            if let screen = preview.paidScreen {
                phase = .paid(screen)
                return
            }
            clearTip()
            quote = preview.pay
            phase = .ready(preview)
            if let coupon, preview.pay != nil, Self.canPay(preview) { await price(with: coupon) }
        } catch {
            if case .notFound? = error as? APIError {
                phase = .failed(message: "This payment link isn't available.")
            } else {
                phase = .failed(message: MoneyErrorBody.message(for: error, fallback: "Couldn't open this payment link. Try again."))
            }
        }
    }

    static func canPay(_ preview: PayLinkPreviewDTO) -> Bool {
        preview.status == "open" && preview.checkout?.state == "available"
    }

    /// Prices it again with the coupon. One that can't be used here is said so, and the full price stays.
    private func price(with coupon: DeepLinkRouter.LinkCoupon) async {
        do {
            let answer: InvoicePayQuoteResponse = try await api.request(PayLinksEndpoints.quote(
                token: token,
                body: PayLinkRequest(tipCents: 0, offerRedemptionId: coupon.redemptionId)
            ))
            quote = answer.pay
        } catch {
            self.coupon = nil
            message = MoneyErrorBody.message(for: error, fallback: "Your coupon can't be used on this payment.")
        }
    }

    /// The sheet closed on the receipt: it isn't asked about again.
    func closed() {
        if case .paid = phase { pending.remove(token) }
    }
}

// MARK: - Tips

extension PayLinkCheckoutViewModel {
    /// What will be charged: nil until a tip (or no tip) is picked where the business takes tips.
    var chosen: InvoiceChosenTip? {
        guard let quote else { return nil }
        guard quote.tipsOn else {
            return InvoiceChosenTip(tipCents: 0, totalCents: quote.totalCents, totalText: quote.totalText)
        }
        switch tip {
        case let .preset(key):
            return quote.tipChoices.first { $0.key == key }
                .map { InvoiceChosenTip(tipCents: $0.tipCents, totalCents: $0.totalCents, totalText: $0.totalText) }
        case .noTip:
            return quote.noTip.map { InvoiceChosenTip(tipCents: 0, totalCents: $0.totalCents, totalText: $0.totalText) }
        case .custom:
            return customQuote.map { InvoiceChosenTip(tipCents: $0.tipCents, totalCents: $0.totalCents, totalText: $0.totalText) }
        case nil:
            return nil
        }
    }

    /// The price as it will be charged, the picked tip included; the total itself is on the button.
    var lines: [MoneyLineDTO] {
        guard let quote else { return [] }
        if tip == .custom, let customQuote { return customQuote.lines.filter { $0.key != "total" } }
        var lines = quote.lines.filter { $0.key != "total" }
        if case let .preset(key) = tip, let choice = quote.tipChoices.first(where: { $0.key == key }) {
            lines.append(MoneyLineDTO(key: "tip", label: "Tip", cents: choice.tipCents, text: choice.tipText))
        }
        return lines
    }

    func pick(_ selection: InvoiceTipSelection) {
        guard !isPaying else { return }
        message = nil
        showsCustomTip = selection == .custom
        // Custom counts as picked only once the server has priced the amount.
        tip = selection == .custom && customQuote == nil ? nil : selection
    }

    func applyCustomTip() async {
        guard !isPricingTip else { return }
        let asked = customTipText
        guard let cents = BusinessMoneyFormat.cents(fromDollars: asked) else {
            message = "Enter a tip as an amount, like 5.00."
            return
        }
        isPricingTip = true
        defer { isPricingTip = false }
        do {
            let answer: InvoicePayQuoteResponse = try await api.request(PayLinksEndpoints.quote(
                token: token,
                body: PayLinkRequest(tipCents: cents, offerRedemptionId: coupon?.redemptionId)
            ))
            // Typed over while it was being priced: that price is for other words.
            guard customTipText == asked else { return }
            customQuote = answer.pay
            tip = .custom
            message = nil
        } catch {
            customTipEdited()
            message = MoneyErrorBody.message(for: error, fallback: "Couldn't price that tip. Try another amount.")
        }
    }

    private func customTipEdited() {
        customQuote = nil
        if tip == .custom { tip = nil }
    }

    private func clearTip() {
        customTipText = ""
        customQuote = nil
        tip = nil
        showsCustomTip = false
    }
}

// MARK: - Paying

extension PayLinkCheckoutViewModel {
    private enum Heard {
        case paid(PaidScreenDTO)
        case notTaken(refusal: String?)
        case unknown
    }

    func pay() async {
        guard case .ready = phase, let chosen, !isPaying else { return }
        isPaying = true
        message = nil
        defer { isPaying = false }
        let sheet: CounterPayResponse
        do {
            sheet = try await api.request(PayLinksEndpoints.pay(
                token: token,
                body: PayLinkRequest(
                    tipCents: chosen.tipCents,
                    expectedTotalCents: chosen.totalCents,
                    offerRedemptionId: coupon?.redemptionId
                )
            ))
        } catch {
            await startRefused(error)
            return
        }
        // Remembered before the card is asked for, so a payment the app is closed on is asked about next time.
        pending.add(token)
        let outcome = await checkout.present(PaymentIntentSheetParams(
            clientSecret: sheet.clientSecret,
            customer: sheet.customerId,
            ephemeralKey: sheet.ephemeralKey,
            publishableKey: sheet.publishableKey
        ))
        switch outcome {
        case .paid:
            await finish()
        case .canceled:
            pending.remove(token)
            await releaseCoupon()
        case let .declined(text), let .failed(text):
            // The answer to a charge may have been lost on the way: the server is asked before it can be paid again.
            guard await settle() else { return }
            await releaseCoupon()
            message = text
        }
    }

    private func finish() async {
        switch await confirm() {
        case let .paid(screen):
            phase = .paid(screen)
        case let .notTaken(refusal?):
            pending.remove(token)
            await read()
            message = refusal
        case .notTaken(nil), .unknown:
            phase = .confirming
        }
        moneyMoved()
    }

    /// The receipt is in Mail, and one thing fewer waits under "To pay".
    private func moneyMoved() {
        NotificationCenter.default.post(name: .mailboxMailChanged, object: nil)
        if api === APIClient.shared { ToPayCountStore.shared.moneyChanged() }
    }

    private func confirm() async -> Heard {
        do {
            let answer: PayLinkPaidResponse = try await api.request(PayLinksEndpoints.confirm(token: token))
            return .paid(answer.paidScreen)
        } catch {
            if case let .refused(text) = MoneyErrorBody.confirmAnswer(for: error) { return .notTaken(refusal: text) }
            if case .notFound? = error as? APIError { return .notTaken(refusal: nil) }
            let nothingTaken: Set<String> = ["PAYMENT_NOT_COMPLETE", "NO_PAYMENT", "already_paid", "void", "checkout_in_progress"]
            return nothingTaken.contains(MoneyErrorBody.from(error)?.code ?? "") ? .notTaken(refusal: nil) : .unknown
        }
    }

    /// Nothing was taken. Where the link itself changed (a new total, paid, cancelled, someone else is paying) it is
    /// read again, and the server's sentence stays.
    private func startRefused(_ error: any Error) async {
        let text = MoneyErrorBody.message(for: error, fallback: "Couldn't start this payment. Try again.")
        let code = MoneyErrorBody.from(error)?.code ?? ""
        let couponOver: Set<String> = [MoneyErrorBody.couponGone, "ALREADY_REDEEMED", "COUPON_EXPIRED"]
        if couponOver.contains(code) { coupon = nil }
        if couponOver.contains(code) || ["QUOTE_CHANGED", "already_paid", "void", "unavailable", "checkout_in_progress"].contains(code) {
            await read()
        }
        message = text
    }

    /// Backing out lets the coupon go, so it can be used in store or on another try.
    private func releaseCoupon() async {
        guard let coupon else { return }
        _ = try? await api.request(MailOffersEndpoints.release(deliveryId: coupon.deliveryId), as: OfferReleaseResponse.self)
    }
}

/// The payment links this account was paying when the app last heard, by a hash: the link itself isn't kept.
@MainActor
struct PendingPayLinks {
    private let defaults: UserDefaults
    private let key: String?

    init(account: String? = CounterPayAttempts.signedInAccount, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        key = account.map { "pantopus.payLink.pending.\($0)" }
    }

    func contains(_ token: String) -> Bool {
        hashes.contains(Self.hash(token))
    }

    func add(_ token: String) {
        guard let key else { return }
        // A few are plenty: each is asked about the next time its link opens.
        defaults.set(Array((hashes.filter { $0 != Self.hash(token) } + [Self.hash(token)]).suffix(20)), forKey: key)
    }

    func remove(_ token: String) {
        guard let key else { return }
        defaults.set(hashes.filter { $0 != Self.hash(token) }, forKey: key)
    }

    private var hashes: [String] {
        key.flatMap { defaults.stringArray(forKey: $0) } ?? []
    }

    private static func hash(_ token: String) -> String {
        SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}
