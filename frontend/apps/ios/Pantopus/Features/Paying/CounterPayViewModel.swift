//
//  CounterPayViewModel.swift
//  Pantopus
//
//  Paying a business at its counter: the amount the customer types (`POST /api/businesses/:id/counter-pay`), with a
//  clipped mail coupon when it was opened from one ("Order with 25% off", Wave E, `offer_redemption_id`). The server
//  prices it (`…/counter-pay/quote`), so every line, the tip choices and the total on screen are its own. Pay opens
//  the same Stripe PaymentSheet invoices use (`CheckoutCoordinator`) and is confirmed through the invoice's own
//  confirm route. Backing out lets a coupon go (`…/release`) so it can be used again.
//
//  One payment, however it is interrupted: an attempt is written down before it starts (`CounterPayAttempts`) and
//  asked about the next time this counter opens. Until the server has answered, nothing new can be paid here.
//

import Foundation
import Observation

/// What opens a business's counter.
struct CounterPayTarget: Identifiable, Hashable {
    let businessId: String
    let businessName: String
    /// The counter's username; a business without one has no counter.
    let username: String?
    var coupon: Coupon?

    /// The clipped mail coupon the payment carries.
    struct Coupon: Hashable {
        let deliveryId: String
        let redemptionId: String
        let label: String?
        let minPurchaseCents: Int
    }

    var id: String {
        coupon?.redemptionId ?? businessId
    }
}

@Observable
@MainActor
final class CounterPayViewModel {
    enum Phase: Equatable {
        case checking
        /// The business isn't taking payments on Pantopus right now.
        case unavailable(message: String)
        /// The last payment here may have gone through: the server hasn't said yet, so nothing new starts.
        case unsettled(message: String)
        case ready
        case paid(Paid)
    }

    struct Paid: Equatable {
        let message: String
        /// The server has said the payment went through. Until then the card was only accepted.
        let confirmed: Bool
        /// The green screen to show the staff, from a server that sends it.
        var screen: PaidScreenDTO?
        /// It went through before this sheet was opened.
        var isEarlier = false
    }

    private(set) var phase: Phase = .checking
    var amountText = "" {
        didSet { if oldValue != amountText { amountChanged() } }
    }

    /// "What's it for?", which the business reads on the payment.
    var memo = "" {
        didSet { if memo.count > Self.memoLimit { memo = String(memo.prefix(Self.memoLimit)) } }
    }

    private(set) var quote: InvoicePayQuoteDTO?
    private(set) var isQuoting = false
    private(set) var isPaying = false
    /// The server's refusal for this amount (under the minimum, the coupon is held elsewhere), or a failed payment.
    private(set) var message: String?
    /// The tip picked, where the business takes tips; none until the payer picks.
    private(set) var tipKey: String?
    /// The coupon was used on another purchase, or ran out, meanwhile: the amount is priced without it now.
    private(set) var couponIsGone = false

    let target: CounterPayTarget
    private let api: APIClient
    private let checkout: CheckoutCoordinator
    private let attempts: CounterPayAttempts
    private var minCents = 100
    private var maxCents = 500_000
    private var tipCents = 0
    private var quoteTask: Task<Void, Never>?
    /// The payment under way: the same terms keep its request id, so asking twice makes one payment.
    private var attempt: CounterPayAttempt?
    /// The counter as whoever opened this has just read it: used once, then it is read afresh.
    private var page: CounterPageResponse?

    static let memoLimit = 60

    init(
        target: CounterPayTarget,
        page: CounterPageResponse? = nil,
        api: APIClient = .shared,
        checkout: CheckoutCoordinator = CheckoutCoordinator(),
        attempts: CounterPayAttempts = CounterPayAttempts()
    ) {
        self.target = target
        self.page = page
        self.api = api
        self.checkout = checkout
        self.attempts = attempts
    }

    /// The app's one reading of typed dollars: "12,50" is $12.50 where a comma is the decimal point.
    var amountCents: Int? {
        BusinessMoneyFormat.cents(fromDollars: amountText)
    }

    /// The coupon that still comes off; none once it was used elsewhere.
    var coupon: CounterPayTarget.Coupon? {
        couponIsGone ? nil : target.coupon
    }

    var canPay: Bool {
        // A payment that didn't go through can be tried again; a refused amount has no quote at all.
        quote != nil && !isQuoting && !isPaying
    }

    /// Whether a business takes payments at its counter now; a read that fails says no.
    static func isOpen(username: String?, api: APIClient = .shared) async -> Bool {
        guard let username, !username.isEmpty else { return false }
        let page = try? await api.request(MailOffersEndpoints.counterPage(username: username), as: CounterPageResponse.self)
        return page?.open == true
    }

    static func dollars(_ cents: Int) -> String {
        let value = Decimal(cents) / 100
        return value.formatted(.currency(code: "USD"))
    }
}

// MARK: - Opening the counter

extension CounterPayViewModel {
    func load() async {
        guard phase == .checking else { return }
        if let waiting = attempts.load(businessId: target.businessId), let invoiceId = waiting.invoiceId {
            guard await settle(waiting, invoiceId: invoiceId) else { return }
        }
        await readCounter()
    }

    /// "Check again", for a payment the server couldn't speak for.
    func checkAgain() async {
        guard case .unsettled = phase else { return }
        phase = .checking
        await load()
    }

    /// The receipt of an earlier payment was read: a new payment can start.
    func payAgain() async {
        closed()
        // What was typed was for the payment just read: its amount isn't left one tap from being paid again.
        amountText = ""
        memo = ""
        phase = .checking
        await readCounter()
    }

    /// The payer closed the sheet. A payment whose end they saw isn't asked about again; any other still is.
    func closed() {
        guard case let .paid(paid) = phase, paid.confirmed else { return }
        attempt = nil
        attempts.clear(businessId: target.businessId)
    }

    /// The counter: as it was just read by whoever opened this, the first time.
    private func counter(_ username: String) async throws -> CounterPageResponse {
        if let known = page {
            page = nil
            return known
        }
        return try await api.request(MailOffersEndpoints.counterPage(username: username))
    }

    private func readCounter() async {
        let closed = target.coupon == nil
            ? "\(target.businessName) isn't taking payments on Pantopus right now."
            : "\(target.businessName) isn't taking payments on Pantopus right now. Show the QR in store instead."
        guard let username = target.username, !username.isEmpty else {
            phase = .unavailable(message: closed)
            return
        }
        do {
            let page = try await counter(username)
            guard page.open else {
                phase = .unavailable(message: closed)
                return
            }
            minCents = page.minCents
            maxCents = page.maxCents
            phase = .ready
            resumeTyping()
        } catch {
            phase = .unavailable(message: closed)
        }
    }

    /// What became of a payment whose end the app didn't see. True when nothing was taken, so another can be made.
    private func settle(_ waiting: CounterPayAttempt, invoiceId: String) async -> Bool {
        switch await ask(invoiceId: invoiceId) {
        case let .paid(screen):
            NotificationCenter.default.post(name: .mailboxMailChanged, object: nil)
            phase = .paid(Paid(
                message: "You paid \(target.businessName) \(Self.dollars(waiting.terms.totalCents)).",
                confirmed: true,
                screen: screen,
                isEarlier: !isPaying
            ))
            return false
        case let .notTaken(refusal):
            // Nothing was charged. The same terms go on under the same request id, unless that payment was voided.
            attempt = waiting
            forgetIfVoid(refusal)
            return true
        case .unknown:
            phase = .unsettled(message: "Your last payment here, \(Self.dollars(waiting.terms.totalCents)), is still being "
                + "checked. Wait for the answer before you pay again, so you aren't charged twice.")
            return false
        }
    }

    /// The amount and note of an interrupted payment, typed in again.
    private func resumeTyping() {
        let waiting = attempt ?? attempts.load(businessId: target.businessId)
        guard let waiting, amountText.isEmpty, waiting.terms.redemptionId == coupon?.redemptionId else { return }
        attempt = waiting
        memo = waiting.terms.memo
        amountText = String(format: "%.2f", Double(waiting.terms.cents) / 100)
    }
}

// MARK: - Pricing

extension CounterPayViewModel {
    private func amountChanged() {
        quoteTask?.cancel()
        quote = nil
        message = nil
        tipKey = nil
        tipCents = 0
        isQuoting = false
        guard let cents = amountCents else {
            // Nothing is said while an amount is still being typed ("0.", "12,").
            let unfinished = amountText.hasSuffix(",") || amountText.allSatisfy { "0., ".contains($0) }
            message = unfinished ? nil : "Enter the amount in dollars, like 12.50."
            return
        }
        guard cents >= minCents, cents <= maxCents else {
            message = "Enter an amount between \(Self.dollars(minCents)) and \(Self.dollars(maxCents))."
            return
        }
        isQuoting = true
        quoteTask = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            await self?.price(cents)
        }
    }

    func pickTip(_ choice: InvoicePayQuoteDTO.TipChoice?) {
        guard !isPaying else { return }
        tipKey = choice?.key ?? "none"
        tipCents = choice?.tipCents ?? 0
        guard let cents = amountCents else { return }
        isQuoting = true
        quoteTask?.cancel()
        quoteTask = Task { [weak self] in await self?.price(cents) }
    }

    /// `saying`: what stays on screen above the new price (why it changed).
    private func price(_ cents: Int, saying note: String? = nil) async {
        defer { if !Task.isCancelled { isQuoting = false } }
        do {
            let answer: InvoicePayQuoteResponse = try await api.request(MailOffersEndpoints.counterQuote(
                businessId: target.businessId,
                body: CounterPayRequest(amountCents: cents, tipCents: tipCents, offerRedemptionId: coupon?.redemptionId)
            ))
            guard !Task.isCancelled, amountCents == cents else { return }
            quote = answer.pay
            message = note
        } catch {
            guard !Task.isCancelled, amountCents == cents else { return }
            quote = nil
            let text = MoneyErrorBody.message(for: error, fallback: "Couldn't price this payment. Try again.")
            if dropsCoupon(for: error) {
                await price(cents, saying: text)
            } else {
                message = text
            }
        }
    }

    /// The coupon can't be used any more: used on another purchase, before Pay or while this one was being paid, or over.
    /// From here the payment goes without it and its tip, so paying the full price is a new choice. False for any other
    /// refusal, or when it had gone already.
    private func dropsCoupon(for error: any Error) -> Bool {
        let over: Set<String> = [MoneyErrorBody.couponGone, "ALREADY_REDEEMED", "COUPON_EXPIRED"]
        guard coupon != nil, let code = MoneyErrorBody.from(error)?.code, over.contains(code) else { return false }
        couponIsGone = true
        tipKey = nil
        tipCents = 0
        return true
    }
}

// MARK: - Paying

extension CounterPayViewModel {
    private enum Heard {
        case paid(PaidScreenDTO?)
        /// Nothing was taken; `refusal` when the server says why.
        case notTaken(refusal: (any Error)?)
        case unknown
    }

    /// Pay → PaymentSheet → confirm. The server's total is what is charged; a changed one is refused and re-priced.
    func pay() async {
        guard let cents = amountCents, let quote, canPay else { return }
        isPaying = true
        message = nil
        defer { isPaying = false }
        var current = started(CounterPayAttempt.Terms(
            cents: cents,
            tipCents: tipCents,
            totalCents: quote.totalCents,
            memo: memo.trimmingCharacters(in: .whitespacesAndNewlines),
            redemptionId: coupon?.redemptionId
        ))
        let sheet: CounterPayResponse
        do {
            sheet = try await api.request(MailOffersEndpoints.counterPay(
                businessId: target.businessId,
                body: CounterPayRequest(
                    amountCents: cents,
                    tipCents: tipCents,
                    memo: current.terms.memo,
                    expectedTotalCents: quote.totalCents,
                    clientRequestId: current.requestId,
                    offerRedemptionId: current.terms.redemptionId
                )
            ))
        } catch {
            await startRefused(error, attempt: current, cents: cents)
            return
        }
        // Written down before the card is asked for: what is charged from here on can always be asked about.
        current.invoiceId = sheet.invoiceId
        keep(current)
        let outcome = await checkout.present(PaymentIntentSheetParams(
            clientSecret: sheet.clientSecret,
            customer: sheet.customerId,
            ephemeralKey: sheet.ephemeralKey,
            publishableKey: sheet.publishableKey
        ))
        switch outcome {
        case .paid:
            await finish(current, quote: quote, cents: cents)
        case .canceled:
            attempts.clear(businessId: target.businessId)
            await release()
        case let .declined(text), let .failed(text):
            await sheetFailed(current, saying: text)
        }
    }

    /// The sheet ended with an error, which can also mean the answer to a charge was lost on the way. The server is asked
    /// before anything new can be paid here.
    private func sheetFailed(_ current: CounterPayAttempt, saying text: String) async {
        if let invoiceId = current.invoiceId, await !settle(current, invoiceId: invoiceId) { return }
        attempts.clear(businessId: target.businessId)
        await release()
        message = text
    }

    /// The attempt these terms belong to: the one under way, or a new one under its own request id.
    private func started(_ terms: CounterPayAttempt.Terms) -> CounterPayAttempt {
        if let attempt, attempt.terms == terms { return attempt }
        let new = CounterPayAttempt(requestId: UUID().uuidString.lowercased(), terms: terms, invoiceId: nil, startedAt: Date())
        keep(new)
        return new
    }

    private func keep(_ current: CounterPayAttempt) {
        attempt = current
        attempts.save(current, businessId: target.businessId)
    }

    /// The card was accepted: the server asks Stripe, and what it says is shown.
    private func finish(_ current: CounterPayAttempt, quote: InvoicePayQuoteDTO, cents: Int) async {
        var heard = Heard.unknown
        if let invoiceId = current.invoiceId { heard = await ask(invoiceId: invoiceId) }
        switch heard {
        case let .paid(screen):
            NotificationCenter.default.post(name: .mailboxMailChanged, object: nil)
            phase = .paid(Paid(
                message: "Paid \(quote.totalText) to \(target.businessName).",
                confirmed: true,
                screen: screen
            ))
        case let .notTaken(refusal?):
            // Refused at this moment (the coupon was used elsewhere): nothing was taken, and the server says why.
            attempts.clear(businessId: target.businessId)
            forgetIfVoid(refusal)
            await refused(refusal, cents: cents)
        case .notTaken(nil), .unknown:
            // The server finishes it from Stripe's word, so nothing is called paid yet; this counter asks again.
            NotificationCenter.default.post(name: .mailboxMailChanged, object: nil)
            phase = .paid(Paid(
                message: "Your receipt comes when it goes through. If it can't, your card isn't charged.",
                confirmed: false
            ))
        }
    }

    /// Has the server ask Stripe about a payment, and says what it heard.
    private func ask(invoiceId: String) async -> Heard {
        do {
            let answer = try await api.request(
                BusinessInvoicesEndpoints.confirmInvoicePayment(id: invoiceId),
                as: BusinessInvoiceResponse.self
            )
            return .paid(answer.paidScreen)
        } catch {
            if case .refused = MoneyErrorBody.confirmAnswer(for: error) { return .notTaken(refusal: error) }
            switch error as? APIError {
            case .notFound, .forbidden:
                // Not a payment of this account's.
                return .notTaken(refusal: nil)
            default:
                let nothingTaken: Set<String> = ["PAYMENT_NOT_COMPLETE", "NO_PAYMENT"]
                return nothingTaken.contains(MoneyErrorBody.from(error)?.code ?? "") ? .notTaken(refusal: nil) : .unknown
            }
        }
    }

    private func startRefused(_ error: any Error, attempt current: CounterPayAttempt, cents: Int) async {
        if MoneyErrorBody.from(error)?.code == "ALREADY_PAID", let invoiceId = current.invoiceId,
           case let .paid(screen) = await ask(invoiceId: invoiceId) {
            phase = .paid(Paid(message: "This payment already went through.", confirmed: true, screen: screen, isEarlier: true))
            return
        }
        forgetIfVoid(error)
        await refused(error, cents: cents, fallback: "Couldn't start this payment. Try again.")
    }

    /// A voided payment can't go on: the next one, even for the same amount, has its own request id.
    private func forgetIfVoid(_ refusal: (any Error)?) {
        guard let refusal, MoneyErrorBody.from(refusal)?.code == "INVOICE_VOID" else { return }
        attempt = nil
        attempts.clear(businessId: target.businessId)
    }

    /// Nothing was taken. A total that changed is priced again; so is one whose coupon had gone, without it.
    private func refused(
        _ error: any Error,
        cents: Int,
        fallback: String = "This payment didn't go through. Your card was not charged."
    ) async {
        let text = MoneyErrorBody.message(for: error, fallback: fallback)
        message = text
        guard dropsCoupon(for: error) || MoneyErrorBody.from(error)?.code == "QUOTE_CHANGED" else { return }
        quote = nil
        isQuoting = true
        await price(cents, saying: text)
    }

    /// The payer backed out: the coupon is theirs to use again.
    private func release() async {
        guard let coupon else { return }
        _ = try? await api.request(MailOffersEndpoints.release(deliveryId: coupon.deliveryId), as: OfferReleaseResponse.self)
    }
}
