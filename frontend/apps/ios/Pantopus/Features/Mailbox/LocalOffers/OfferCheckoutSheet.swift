//
//  OfferCheckoutSheet.swift
//  Pantopus
//
//  "Order with 25% off" (Wave E): paying the business on Pantopus with the
//  clipped coupon attached. It is the business's counter payment (the amount
//  the customer types, `POST /api/businesses/:id/counter-pay`) with
//  `offer_redemption_id`: the server prices it (`…/counter-pay/quote`), so the
//  coupon line, tax, tip choices and total on screen are its own. Pay opens
//  the same Stripe PaymentSheet invoices use (`CheckoutCoordinator`) and is
//  confirmed through the invoice's own confirm route. Backing out lets the
//  coupon go (`…/release`) so it can be used again.
//

import Observation
import SwiftUI

@Observable
@MainActor
final class OfferCheckoutViewModel {
    enum Phase: Equatable {
        case checking
        /// The business isn't taking payments on Pantopus right now.
        case unavailable(message: String)
        case ready
        case paid(message: String)
    }

    private(set) var phase: Phase = .checking
    var amountText = "" {
        didSet { if oldValue != amountText { amountChanged() } }
    }

    private(set) var quote: InvoicePayQuoteDTO?
    private(set) var isQuoting = false
    private(set) var isPaying = false
    /// The server's refusal for this amount (under the minimum, the coupon is held elsewhere), or a failed payment.
    private(set) var message: String?
    /// The tip picked, where the business takes tips; none until the payer picks.
    private(set) var tipKey: String?

    let request: OfferCheckoutRequest
    private let api: APIClient
    private let checkout: CheckoutCoordinator
    private var minCents = 100
    private var maxCents = 500_000
    private var tipCents = 0
    private var quoteTask: Task<Void, Never>?
    private struct PaymentAttempt: Equatable {
        let cents: Int
        let tipCents: Int
        let totalCents: Int
    }

    /// Idempotency key for the active payment terms; regenerated if the payer changes the subtotal or tip after a prior
    /// attempt so the server never rejects an edited amount with 409 COUNTER_REQUEST_REUSED.
    private var clientRequestId = UUID().uuidString.lowercased()
    private var lastAttemptedPayment: PaymentAttempt?

    init(request: OfferCheckoutRequest, api: APIClient = .shared, checkout: CheckoutCoordinator = CheckoutCoordinator()) {
        self.request = request
        self.api = api
        self.checkout = checkout
    }

    var amountCents: Int? {
        let cleaned = amountText.replacingOccurrences(of: ",", with: "").trimmingCharacters(in: .whitespaces)
        guard let value = Decimal(string: cleaned), value > 0 else { return nil }
        return NSDecimalNumber(decimal: value * 100).rounding(accordingToBehavior: nil).intValue
    }

    var canPay: Bool {
        // A payment that didn't go through can be tried again; a refused amount has no quote at all.
        quote != nil && !isQuoting && !isPaying
    }

    func load() async {
        guard phase == .checking else { return }
        let closed = "\(request.business.name) isn't taking payments on Pantopus right now. Show the QR in store instead."
        guard let username = request.counterUsername, !username.isEmpty else {
            phase = .unavailable(message: closed)
            return
        }
        do {
            let page: CounterPageResponse = try await api.request(MailOffersEndpoints.counterPage(username: username))
            guard page.open else {
                phase = .unavailable(message: closed)
                return
            }
            minCents = page.minCents
            maxCents = page.maxCents
            phase = .ready
        } catch {
            phase = .unavailable(message: closed)
        }
    }

    private func amountChanged() {
        quoteTask?.cancel()
        quote = nil
        message = nil
        tipKey = nil
        tipCents = 0
        isQuoting = false
        guard let cents = amountCents else { return }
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
        tipKey = choice?.key ?? "none"
        tipCents = choice?.tipCents ?? 0
        guard let cents = amountCents else { return }
        isQuoting = true
        quoteTask?.cancel()
        quoteTask = Task { [weak self] in await self?.price(cents) }
    }

    private func price(_ cents: Int) async {
        defer { if !Task.isCancelled { isQuoting = false } }
        do {
            let answer: InvoicePayQuoteResponse = try await api.request(MailOffersEndpoints.counterQuote(
                businessId: request.business.id,
                body: CounterPayRequest(amountCents: cents, tipCents: tipCents, offerRedemptionId: request.redemptionId)
            ))
            guard !Task.isCancelled, amountCents == cents else { return }
            quote = answer.pay
            message = nil
        } catch {
            guard !Task.isCancelled, amountCents == cents else { return }
            quote = nil
            message = MoneyErrorBody.message(for: error, fallback: "Couldn't price this payment. Try again.")
        }
    }

    /// Pay → PaymentSheet → confirm. The server's total is what is charged; a changed one is refused and re-priced.
    func pay() async {
        guard let cents = amountCents, let quote, !isPaying else { return }
        let attempt = PaymentAttempt(cents: cents, tipCents: tipCents, totalCents: quote.totalCents)
        if let previous = lastAttemptedPayment, previous != attempt {
            clientRequestId = UUID().uuidString.lowercased()
        }
        lastAttemptedPayment = attempt
        isPaying = true
        message = nil
        defer { isPaying = false }
        let sheet: CounterPayResponse
        do {
            sheet = try await api.request(MailOffersEndpoints.counterPay(
                businessId: request.business.id,
                body: CounterPayRequest(
                    amountCents: cents,
                    tipCents: tipCents,
                    expectedTotalCents: quote.totalCents,
                    clientRequestId: clientRequestId,
                    offerRedemptionId: request.redemptionId
                )
            ))
        } catch {
            message = MoneyErrorBody.message(for: error, fallback: "Couldn't start this payment. Try again.")
            return
        }
        let outcome = await checkout.present(PaymentIntentSheetParams(
            clientSecret: sheet.clientSecret,
            customer: sheet.customerId,
            ephemeralKey: sheet.ephemeralKey,
            publishableKey: sheet.publishableKey
        ))
        switch outcome {
        case .paid:
            if let invoiceId = sheet.invoiceId {
                // The Stripe webhook reconciles too; a failed confirm here is not a failed payment.
                _ = try? await api.request(
                    BusinessInvoicesEndpoints.confirmInvoicePayment(id: invoiceId),
                    as: BusinessInvoiceResponse.self
                )
            }
            NotificationCenter.default.post(name: .mailboxMailChanged, object: nil)
            phase = .paid(message: "Paid \(quote.totalText) to \(request.business.name). Your receipt is in your Vault.")
        case .canceled:
            await release()
        case let .declined(text), let .failed(text):
            await release()
            message = text
        }
    }

    /// The payer backed out: the coupon is theirs to use again.
    func release() async {
        _ = try? await api.request(MailOffersEndpoints.release(deliveryId: request.deliveryId), as: OfferReleaseResponse.self)
    }

    static func dollars(_ cents: Int) -> String {
        let value = Decimal(cents) / 100
        return value.formatted(.currency(code: "USD"))
    }
}

/// The sheet: the amount, the server's lines with the coupon taken off, tip choices where the business takes
/// tips, and Pay.
@MainActor
struct OfferCheckoutSheet: View {
    @State private var viewModel: OfferCheckoutViewModel
    @FocusState private var amountFocused: Bool
    @Environment(\.dismiss) private var dismiss
    private let onFinished: @MainActor () -> Void

    init(request: OfferCheckoutRequest, onFinished: @escaping @MainActor () -> Void) {
        _viewModel = State(initialValue: OfferCheckoutViewModel(request: request))
        self.onFinished = onFinished
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: Spacing.s4) {
                    switch viewModel.phase {
                    case .checking:
                        Shimmer(height: 56, cornerRadius: Radii.lg)
                        Shimmer(height: 140, cornerRadius: Radii.lg)
                    case let .unavailable(message):
                        notice(icon: .store, text: message, ink: Theme.Color.appTextSecondary)
                    case .ready:
                        ready
                    case let .paid(message):
                        paid(message)
                    }
                }
                .padding(Spacing.s4)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Theme.Color.appBg)
            .navigationTitle("Pay \(viewModel.request.business.name)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(isPaid ? "Done" : "Cancel") { close() }
                        .accessibilityIdentifier("offerCheckout.close")
                }
            }
        }
        .task { await viewModel.load() }
        .dismissesKeyboardOnTapOutside()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("offerCheckout")
    }

    private var isPaid: Bool {
        if case .paid = viewModel.phase { return true }
        return false
    }

    private func close() {
        if isPaid { onFinished() }
        dismiss()
    }

    @ViewBuilder private var ready: some View {
        if let label = viewModel.request.discountLabel {
            HStack(spacing: Spacing.s2) {
                Icon(.ticket, size: 16, color: Theme.Color.warningStrong)
                Text("Your coupon is attached: \(label)")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(Theme.Color.warningStrong)
                Spacer(minLength: Spacing.s0)
            }
            .padding(Spacing.s3)
            .background(Theme.Color.warningBg)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(Theme.Color.warningLight, lineWidth: 1)
            )
            .accessibilityIdentifier("offerCheckout.coupon")
        }
        VStack(alignment: .leading, spacing: 6) {
            Text("Order total before the coupon")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s1) {
                Text("$")
                    .font(.system(size: 22, weight: .semibold))
                    .foregroundStyle(Theme.Color.appTextSecondary)
                    .allowsHitTesting(false)
                TextField("0.00", text: $viewModel.amountText)
                    .font(.system(size: 22, weight: .semibold))
                    .monospacedDigit()
                    .keyboardType(.decimalPad)
                    .focused($amountFocused)
                    .accessibilityIdentifier("offerCheckout.amount")
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 52)
            .typesInFieldOnTap($amountFocused)
            .background(Theme.Color.appSurface)
            .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                    .stroke(amountFocused ? Theme.Color.primary600 : Theme.Color.appBorder, lineWidth: 1)
            )
            if viewModel.request.minPurchaseCents > 0 {
                Text("Minimum purchase \(OfferCheckoutViewModel.dollars(viewModel.request.minPurchaseCents)).")
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
        if let message = viewModel.message {
            notice(icon: .alertTriangle, text: message, ink: Theme.Color.warningStrong)
                .accessibilityIdentifier("offerCheckout.message")
        }
        if let quote = viewModel.quote {
            OfferQuoteLines(lines: quote.lines)
            if quote.tipsOn, !quote.tipChoices.isEmpty {
                tips(quote)
            }
            if let note = quote.noFeeText {
                Text(note)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        } else if viewModel.isQuoting {
            Shimmer(height: 150, cornerRadius: Radii.lg)
        }
        PrimaryButton(
            title: viewModel.quote.map { "Pay \($0.totalText)" } ?? "Pay",
            isLoading: viewModel.isPaying,
            isEnabled: viewModel.canPay
        ) {
            amountFocused = false
            await viewModel.pay()
        }
        .accessibilityIdentifier("offerCheckout.pay")
        Text("Held for this checkout for ten minutes. If you back out, the coupon is yours to use again.")
            .font(.system(size: 12))
            .foregroundStyle(Theme.Color.appTextMuted)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func tips(_ quote: InvoicePayQuoteDTO) -> some View {
        VStack(alignment: .leading, spacing: Spacing.s2) {
            Text("Add a tip")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Theme.Color.appTextSecondary)
            HStack(spacing: Spacing.s2) {
                tipChip("No tip", selected: viewModel.tipKey == nil || viewModel.tipKey == "none") { viewModel.pickTip(nil) }
                ForEach(quote.tipChoices) { choice in
                    tipChip(choice.label, selected: viewModel.tipKey == choice.key) { viewModel.pickTip(choice) }
                }
            }
            if let note = quote.tipNote {
                Text(note)
                    .font(.system(size: 12))
                    .foregroundStyle(Theme.Color.appTextMuted)
            }
        }
    }

    private func tipChip(_ label: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(selected ? Theme.Color.appTextInverse : Theme.Color.appText)
                .padding(.horizontal, 14)
                .frame(minHeight: 40)
                .background(selected ? Theme.Color.primarySolid : Theme.Color.appSurface)
                .clipShape(Capsule())
                .overlay(Capsule().stroke(selected ? Color.clear : Theme.Color.appBorder, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    private func paid(_ message: String) -> some View {
        VStack(spacing: Spacing.s3) {
            Icon(.circleCheck, size: 44, color: Theme.Color.success)
            Text("Paid")
                .font(.system(size: 22, weight: .bold))
                .foregroundStyle(Theme.Color.appText)
            Text(message)
                .font(.system(size: 14))
                .foregroundStyle(Theme.Color.appTextSecondary)
                .multilineTextAlignment(.center)
            PrimaryButton(title: "Done") { close() }
                .padding(.top, Spacing.s2)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, Spacing.s8)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("offerCheckout.paid")
    }

    private func notice(icon: PantopusIcon, text: String, ink: Color) -> some View {
        HStack(alignment: .top, spacing: Spacing.s2) {
            Icon(icon, size: 16, color: ink)
            Text(text)
                .font(.system(size: 13))
                .foregroundStyle(ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: Spacing.s0)
        }
        .padding(Spacing.s3)
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }
}

/// The server's lines in its order: the coupon's line in green, the total bold.
@MainActor
private struct OfferQuoteLines: View {
    let lines: [MoneyLineDTO]

    var body: some View {
        VStack(spacing: Spacing.s0) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                HStack {
                    Text(line.label)
                    Spacer(minLength: Spacing.s2)
                    Text(line.text)
                        .monospacedDigit()
                }
                .font(.system(size: 14, weight: weight(line)))
                .foregroundStyle(line.key == "coupon" ? Theme.Color.success : Theme.Color.appText)
                .padding(.horizontal, Spacing.s4)
                .padding(.vertical, Spacing.s3)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("offerCheckout.line.\(line.key)")
                if index < lines.count - 1 {
                    Rectangle()
                        .fill(Theme.Color.appBorderSubtle)
                        .frame(height: 1)
                        .padding(.horizontal, Spacing.s4)
                }
            }
        }
        .background(Theme.Color.appSurface)
        .clipShape(RoundedRectangle(cornerRadius: Radii.lg, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: Radii.lg, style: .continuous)
                .stroke(Theme.Color.appBorder, lineWidth: 1)
        )
    }

    private func weight(_ line: MoneyLineDTO) -> Font.Weight {
        line.key == "total" || line.key == "coupon" ? .semibold : .regular
    }
}
